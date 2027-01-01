<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (C) 2026 OpenMasjid-Solutions -->

# Changelog

Release notes for OpenMasjid Display, newest first. These ship inside the app — the
account menu (top right) → **What's new** shows them with no internet needed.

**`## Unreleased`** is the working log on the `dev` branch and lists *every* change; a release
condenses it into a `## X.Y.Z` section carrying only what a masjid needs to be told. See
CLAUDE.md § *The changelog has two audiences*.

## Unreleased

### Added
- **Easier on a phone.** The bar says Display, and under it is a row with Home and your other OpenMasjid apps. In the
  timetable editor every button and section name is whole and easy to press, and so are the forms, lists and Settings.
  The editor scrolls as one page, with Hide preview, Close and Save changes always at the top. On Screens the filter
  button is beside the title, where it covers nothing, and the bar at the bottom marks your page by colour alone.
- **The control panel rests when nobody can see it.** In a browser tab that is not in front it stops fetching pictures
  and checking on your screens, and catches up as soon as you come back. Your televisions carry on as always.
- **The control panel has the new OpenMasjidOS look.** The pages are in a slim column at the side (along the
  bottom on a phone) with the masjid's name and the time at the top. Media and Schedule are now lists: press a
  row and its details open beside it. What your televisions show has not changed.
- **Large live pictures of every screen**, two or more side by side, the same size as your timetables. Each screen
  is a card with a big picture of what it is set to show: its timetable as it looks now, or the latest picture from its
  camera or HDMI device. A screen that is off says so on the picture, and one that is offline or has the wrong time has
  a thin red strip along the bottom of it. **Change** and **Details** are on the card.
- **Large live pictures of every timetable**, with Edit, Duplicate and Delete on each one.
- **A much bigger preview while you edit a timetable.** It has most of the window and stays in view while the
  settings scroll beside it, landscape or portrait. On a tablet it stays at the top; on a phone it
  scrolls with the page.
- **Opens inside your OpenMasjidOS dashboard**, once your OpenMasjidOS can do it. On the masjid's
  own network, Display appears under the dashboard's top bar without a second bar of its own. It opens at once, tells
  the dashboard when you have changes that are not saved, and its links for televisions and websites use Display's own
  address. While another app is in front, Display rests: no pictures, no checking, no sound. It catches up when you come
  back, on the same page and with what you typed. Opened any other way, it is as it was.
- **Colour.** The control panel now has Display's own blue, with cards that stand out from the page, in light and
  dark. If you prefer it neutral, choose **Plain** in OpenMasjidOS under Settings → Appearance and every app
  follows. On its own, or not matching OpenMasjidOS, the choice is here under Settings → Appearance.
- **Search from the top bar.** Press the Search button, `/` or Ctrl+K to find a screen, timetable, camera or
  setting from any page. Under OpenMasjidOS it finds your other apps and OpenMasjidOS's own pages too.
- **The top bar matches your dashboard's.** The masjid's name from OpenMasjidOS is in the middle, the clock follows
  the dashboard's 12 or 24 hours and time zone, and Display's tab is the same size as the others, so nothing moves
  when you change app. On a phone the clock makes room for Search.
- **Move between your OpenMasjid apps from the top bar.** Under OpenMasjidOS it shows Home and every app you
  have, with a dot for the ones that are running. Until your OpenMasjidOS is updated it shows Home and Display.
- **A Change button on every screen**, to change what it shows without opening its details first. It asks
  you to confirm.
- **Find a screen quickly.** On Screens you can search by name or room, and show only the ones that are
  working, need a look, are off, or are one kind of screen.
- **Undo, and a warning before you lose something.** The volunteer PIN, WhatsApp and Advanced settings show
  Undo and Save when you have changed something. Leaving the page, or a timetable you are editing, with
  changes not saved now asks first. So do the forms for a screen, a camera, a schedule rule and a Raspberry Pi.
- **The dashboard can say what each screen shows next.** Along with what is on a screen now, OpenMasjidOS is
  told when it next changes within 7 days, and to what: a schedule starting or ending, or somebody's own
  choice running out. You see it once your OpenMasjidOS has the "On screens now" list.
- **Links from your OpenMasjidOS dashboard open the right place.** One can take you to a screen, a camera, a
  timetable or a part of Settings, or open "change what is showing" for a screen. A link never changes
  anything by itself: you always press the button. If the screen or camera has since been removed, it says so.
- **Links to OpenMasjidOS go to the page they talk about**: alerts, WhatsApp, remote access, your appeals in
  OpenMasjid Donations or the app store, instead of the front page. This needs the matching OpenMasjidOS update.
- **Your masjid's details can come from OpenMasjidOS.** If its Masjid profile has your name, address, time zone
  or coordinates, a new timetable is filled in from there, and each field says so. On a timetable you already
  have nothing changes by itself: where the two differ you are offered **Use this**, and it counts once you save.
- **Manage slideshow pictures by message.** From `!display` you can now see a timetable's slideshow
  pictures as a numbered list, and remove some or all of them. Adding a picture by message works too, once
  OpenMasjidOS can pass the picture on. A donation QR slide you remove this way does not come back.
- **Pictures you add from the panel keep their file name**, so that list can tell you which is which.
  Pictures added before this show as "Unnamed picture".
- **Turn the picture for a TV hung upright.** On a Raspberry Pi screen, open **Screens → Edit** and choose
  how the TV is hung. A portrait timetable then fills the whole TV instead of a strip down the middle, and
  cameras and messages turn with it. Every screen starts as it was until you choose.
- **The Simple design shows your location** under the masjid name, if you have set one, and its countdown
  names the prayer: "14 minutes until Maghrib".
- **Add a donation QR slide.** If you use OpenMasjid Donations, press **Add a donation QR slide** under a
  timetable's announcement slideshow and choose an appeal. The screen shows its name, a code to scan and
  the web address it opens. When the appeal closes its slide goes away by itself, and comes back if you
  open it again. OpenMasjid Donations must be shared online, or a phone could not open the link.
- **A second timetable already knows your masjid.** It starts with the first one's masjid name, location,
  calculation method, Adhan adjustments, time zone, language and logo. Check the Iqamah times, which are
  not copied; use Duplicate for those.
- **The Schedule page's time zone is filled in from your first timetable** if it was never set. If you
  already have schedules it is left as it is, and Settings says so.
- **A link back to your OpenMasjidOS dashboard** in the account menu and on the sign-in page. Where
  Settings says to go to OpenMasjidOS, that is now a link too.
- **Your OpenMasjidOS dashboard can now draw a map of your screens.** Display tells it which
  timetables, cameras, encoders and screens you have, what is on each screen and what is scheduled.
  A camera's user name, password and link path are hidden before anything is sent. You will see the
  map once your OpenMasjidOS has it too.
- **The Companion app can now follow your masjid's calculation.** When another OpenMasjid app reads
  a timetable, it is now also told how the prayer times are calculated — the method and its Fajr
  and Isha angles, the Asr school and your Adhan delays — so a phone working out times wherever it
  is can match the screens in your masjid.
- **The Companion app can tell when someone is at your masjid.** It is now also given the masjid's
  location as set in the timetable, so it can tell when a phone is close by.
- **More time zones, and a box to type any other.** Auckland, Perth, Brisbane, Nairobi, Halifax and
  others are in the short list, every other zone is below it, and you can type a name yourself.
- **A note for masjids far north or south.** Beyond about 48.5 degrees, where the sky does not get fully
  dark on some summer nights, the timetable editor says to check Fajr and Isha for those nights.
- **Reboot, Update, Turn off and Forget networks ask first**, so one stray tap cannot take a screen
  off the wall.

### Fixed
- **Raspberry Pi screens no longer show a note about a link they do not have.** The note about opening the
  panel from another device now appears only on screens that give you a link to copy.
- **The Arabic prayer names no longer run into the English ones** in the Modern design, including names you
  have changed yourself. A very long name is made smaller, so it stays clear of the times.
- **A Raspberry Pi on a 4K TV keeps up.** It took about twenty seconds to draw each picture. It now draws
  at 1080p and fills the 4K screen.
- **A change you save on a Raspberry Pi shows sooner**, and its clock moves on more often. The screen
  used to wait out its full pause between pictures before it looked for a change.
- **The colon in the clock no longer disappears** on a Raspberry Pi that cannot redraw every second.
- **A Raspberry Pi asking for the masjid location now shows the address of its own panel**, and the last
  line of the setup screen is centred.
- **The Raspberry Pi installer counts its steps correctly** when a screen runs on its own.
- **The panel now follows your dashboard's colours before you sign in, and over HTTPS.** Opened directly,
  it kept its own look, because the browser blocked it from asking OpenMasjidOS.
- **Duplicating a timetable copies its slideshow pictures.** They were left behind.
- **On Fridays, the countdown between midnight and Fajr is to Fajr again.** It was counting to
  Jumu'ah instead.
- **Isha after midnight is no longer lost.** Where summer nights are short and Isha falls after
  12:00 AM, the countdown, the Adhan pop-up, the Iqamah countdown and the sound now carry on past
  midnight instead of stopping at it. A fixed Isha Iqamah such as 12:30 AM works too.
- **A new timetable starts in your own time zone.** Left blank, it used to be worked out in UTC, which
  put every prayer time hours out without saying so. A timetable with a location now needs a time
  zone before it can be saved, and its card says "Time zone needed" until it has one.
- **A location that cannot be read is refused.** Typing "40.7N" used to say "Timetable saved" and
  quietly remove the location, and the prayer times with it.
- **Cameras come back by themselves.** A camera that went silent could leave one frozen picture on a
  television for good. Decoder, Raspberry Pi and browser screens now all notice and reconnect, and a
  Pi says "Camera unavailable" when there is no picture.
- **Incorrect-parking alerts now appear on browser and Raspberry Pi screens.** The volunteer was told
  the report was showing, but only decoder screens showed it.
- **A Raspberry Pi running on its own now follows its Schedule and shows its picture slideshow.**
  Both could be set up, and neither did anything.
- **A Raspberry Pi connected to a display server no longer does its nightly reboot while that server
  cannot be reached**, because it would have come back with no prayer times.
- **A parking report is shown only where you choose.** With no display chosen it went to every
  screen; now the page asks which one.
- **You are told when a change could not be saved**, for example because the disk is full. It used to
  say "saved" and lose the change at the next restart.
- **A wrong password, setup code or PIN now says so**, instead of "Please sign in".
- **The volunteer page says it cannot connect when it cannot**, and keeps trying, instead of saying
  the page is turned off.
- **A scheduled change now names every prayer it moves.** When a change set a prayer back to the
  time its own fixed Iqamah rule already gave — say Fajr from 5:45 back to 6:00 — the screens moved
  it, but the reminder along the bottom, the WhatsApp post and the announcement picture left that
  prayer out and named only the others. A prayer set to "Don't show" was left out the same way.
- **A mistyped Iqamah time no longer takes over the screen.** An Iqamah set outside its prayer's
  time — a Fajr Iqamah of 6:25 PM, say — made the screen count down hours "until Iqamah" all
  morning instead of to the next Adhan, and would have run a Fajr countdown, darkened the screen
  for salah and sounded the Iqamah in the evening. Such a time now drives none of that. It still
  shows in the prayer table, so it can be seen and corrected.
- **The panel points out an Iqamah time in the wrong half of the day** — a Fajr Iqamah in the
  afternoon, or an Asr, Maghrib or Isha Iqamah in the morning — and says which time you probably
  meant, in **Salah times → Iqamah times** and in scheduled changes.
- **A volunteer who reaches the 20-report limit is told so**, instead of seeing a network error.

### Security
- **While OpenMasjidOS is down, nobody can choose a password for this panel.** During an outage anyone on
  the masjid's network could set the first one and take over the panel. It now says OpenMasjidOS cannot
  be reached and to try again. A password you saved before still works, and your screens keep running.
- One bad request from the network could stop a Raspberry Pi running on its own, without a password.
- Changing the volunteer PIN now signs out every phone that used the old one.
- Wrong volunteer PINs are now limited across the whole network, not only per phone: after 30 in an
  hour, new sign-ins wait. Phones already signed in are not affected.
- Pictures are checked for their real type and size before they are opened, so a small file holding
  an enormous picture cannot stop the screens.
- The part of the app that keeps the panel up to date live was updated past a published warning.

### Changed
- **Links between OpenMasjidOS and its apps stay in the same browser tab**, and so does the timetable editor.
- **The control panel no longer has background pictures.** It is one flat colour, light or dark, with your
  dashboard's accent colour. A picture you had chosen is not used any more. Your screens keep their backgrounds.
- **Sources is now called Media.** It is the same page, with the same cameras and HDMI devices in it.
- **Messages such as "Settings saved" never get in the way of a tap.**
- **Plainer words** on Screens, Timetables, Media, Schedule and Settings, and a Timetables page with
  nothing in it now offers to make the first one. A decoder box is called a TV player in the panel.
- **Offline, up-to-date and warning labels are easier to read in light mode.**
- Settings no longer says a web browser screen cannot show cameras. It can.
- **Settings is sorted into sections, in plain words.** Appearance, Volunteers and Notifications hold what
  you use day to day, and Advanced holds what you set once: the time zone for schedules, picture quality,
  Raspberry Pi and browser screens, decoder box help, and on a Raspberry Pi its Wi-Fi and display server.
  Each setting says what it does in one line. On a phone the sections are a strip across the top.
- **Easier to read in light mode.**
- **On a phone, the Screens page no longer slides sideways** when a screen has a long link, and the date
  shows under the clock.
- **On a phone, the time at the top stays on one line** whatever lettering the phone uses.
- **On a phone, a Raspberry Pi's own panel no longer slides sideways.**
- Tools used only to build and test the panel were updated past published security warnings, and the
  server's own libraries are now checked for such warnings on every change.

## 0.72.0

A security and reliability update. There is nothing to do after updating.

### Security
- **The video server only accepts video from Display itself.** Before, anyone on the masjid's
  network who knew a timetable's address could send their own picture to every decoder-box screen
  showing it.
- **Passwords, volunteer PINs and a new screen's setup code can no longer be guessed faster** by
  sending the guesses all at once, and a setup code can no longer be guessed by switching addresses.
- **Other apps on the same OpenMasjidOS box can no longer use your sign-in** to change Display's
  settings or watch its live updates.
- **A new screen's pairing code is read off the television only.** The dashboard no longer shows it,
  because typing it from the screen is what proves you can see that screen.

### Fixed
- **Iqamah times stay as you set them.** Saving a timetable after editing the schedule no longer puts
  the old time back, a cleared fixed time is no longer saved as midnight, and the schedule tells you
  when it cannot save a change instead of quietly losing it.
- **The Iqamah CSV template matches the screens on every day of the year**, and a file with a date
  that cannot be read is refused instead of being imported on the wrong dates.
- **The Adhan sound is no longer cut off at Dhuhr**, and turning a sound off, moving an Iqamah or
  uploading a new sound now takes effect the same day.
- **Back-to-back Iqamah changes each get their full WhatsApp notice**, instead of the second waiting
  behind the first.
- **The printed calendar and the Companion app show fixed times to the minute.**
- **The one-command Raspberry Pi install works again** — each release now carries the screen bundle it
  downloads.
- In the control panel: clicking a setting's name no longer changes it, upload buttons work from the
  keyboard, the logo shows when the panel is opened from outside the masjid, and the volunteer page
  asks for the PIN again when its session ends.

## 0.71.0

A security update first: Display now runs on a patched Node.js. The same release lets a Raspberry
Pi screen run on its own with no display server, plays a sound at the Adhan and the Iqamah, keeps
the prayer times on screen beside announcement pictures, gets Fridays right, and gives the Simple
design a portrait layout and much larger times.

### Added

- **A sound at the Adhan and the Iqamah.** Under **Sound** on a timetable, turn on *Play at Adhan*
  and/or *Play at Iqamah*. Each can use the built-in sound — one long beep, easy to hear across a
  hall — or a recording you upload (MP3, M4A, WAV or OGG, up to 5 MB and three minutes), and a
  **Play** button lets you listen first on the computer you are using. On a Friday the Iqamah sound
  follows your Jumu'ah times. The sound travels on the screen's video stream, so it plays on screens
  fed by a decoder box, with the television's volume up; Raspberry Pi screens and browser screens
  stay silent. With both switched off, nothing changes.
- **A Raspberry Pi screen can run on its own, with no display server.** One command on a fresh
  Raspberry Pi OS Lite installs it (the command is in the README). The television shows a one-time
  code: open the screen's address on the masjid's network, enter the code and choose a password, and
  the screen serves its own control panel — timetables, wallpaper, logo, announcement pictures,
  cameras and the volunteer page, with a **Standalone** label at the top so you always know which
  kind of screen you are looking at. It keeps itself up to date, checks every download, and puts
  the previous version back if a new one will not start. If its clock cannot be trusted after a
  power cut, it says so rather than showing times nobody should rely on.
- **Wi-Fi settings on a screen that runs on its own.** **Settings → Wi-Fi** lists the networks the
  screen can see and joins one, so a Pi set up on a cable can move onto Wi-Fi, and one whose network
  password has changed can be put back on without fetching a keyboard. The screen tells you its new
  address once it has joined — that is where you manage it from then on.
- **A screen running on its own can join a display server later, from either end.** On the server:
  **Screens → Add screen → Raspberry Pi → The screen is already running on its own**, with the
  screen's address and password. Or on the screen: **Settings → Display server**, paste the server's
  address — this works even when the server is in another building — and enter the code it shows in
  the server's dashboard. Forget the screen later and it gets its own timetables and password back
  exactly as it left them.
- **A screen managed by a display server copes when the server goes quiet.** It keeps showing the
  timetable, which it works out itself, with a small *Server connection lost* badge in the corner
  instead of a full-screen message. Its own address now shows a status page — which server manages
  it, whether that server is answering, and what is on the television — so you can find out what is
  going on without plugging in a keyboard.
- **One timetable's times can drive several screens.** Under **Location & time zone**, a timetable
  can follow another: it takes the location, calculation method, Iqamah, Jumu'ah and Adhan settings
  of the one it follows, so you change them once, while how it looks stays its own.
- **Ishrāq can be shown on the prayer table**, on both designs. Under **Elements**, set how many
  minutes after sunrise your masjid observes it; leave it blank to hide it.
- **A scheduled Iqamah change can now change Jumu'ah** — move either time, add a third, or remove
  the second (**Salah times → Scheduled Iqamah changes → Change Jumu'ah**).
- **The printed monthly calendar marks the days the Iqamah changes**, with the new times in bold,
  and shows sunrise every day (and Ishrāq when your screens show it).
- **The seconds can go inside the clock** (6:22:05) instead of beside it, under **Elements → Where
  the seconds go**.
- **A 3D-printable case for a Raspberry Pi 4 screen**, in the `3D Prints` folder of the source code.

### Changed

- **Announcement pictures no longer hide the prayer times.** When a slideshow picture comes up the
  screen now splits — the timetable on one side (or underneath, on a portrait screen) and the
  picture, whole rather than cropped, on the other — and the scrolling message keeps its own strip
  along the bottom instead of running across the picture.
- **The Simple design has grown up.** It has a real portrait layout (choosing Simple on a portrait
  screen used to give you Modern), names its two columns ADHAN and IQĀMAH, shows much larger prayer
  times and dates, counts down in words, can use a light or dark page tinted with your theme colour,
  keeps every accent colour readable, and shows a third Jumu'ah. The Modern design's times are a
  step larger too.
- **The control panel follows your OpenMasjidOS dashboard's accent colour**, and its text direction
  for Arabic and Urdu.
- **Adding a screen offers a Raspberry Pi first.** The ways a screen can receive the picture are
  listed best first, and the RTSP decoder box is marked **legacy** — it works exactly as before, and
  every screen already set up that way is untouched.
- **Raspberry Pi screens install only on the Pi 4 family** — the Pi 4 Model B, the Pi 400 and the
  Compute Module 4 (the last two were refused by mistake before). A Pi 5, a Pi Zero or a board it
  does not recognise is refused with a message naming it; the 0.70.0 notes said "a Pi 4 or newer",
  which was wrong. A screen already on a wall keeps working either way, but only the Pi 4 family
  receives new versions.
- **From outside the masjid, you sign in through OpenMasjidOS.** Away from the masjid the control
  panel's own password is not accepted; OpenMasjidOS, with its two-step sign-in, signs you in
  instead. On the masjid's network the password works as before.
- **Update and Terminal say why when they cannot work** on a screen added by its address, and what
  turns them on, instead of looking available and doing nothing.

### Fixed

- **Security: Display now runs on Node.js 22.23.4**, which fixes ten security problems published on
  21 October, one of them serious. If Stripe emailed you about your Node.js version, this is the
  update it means. Nothing looks or works any differently.
- **Fridays are right.** A screen used to count down to a Dhuhr Iqamah nobody was praying, black out
  for it, and give the actual Jumu'ah nothing. Every Jumu'ah now gets its own full-screen countdown
  (numbered when you hold more than one), the quiet screen or hadith runs through it, the Jumu'ah
  row is highlighted on the prayer table, and a hadith set for Dhuhr shows at Jumu'ah.
- **Display opens from outside the masjid.** When your OpenMasjidOS dashboard is used from outside
  the masjid, *Open* on Display used to show a blank white page. The whole control panel now works
  there, and the links it shows point at Display.
- **A slideshow picture could freeze a screen until its decoder box was unplugged.** The video now
  stays within what a decoder box can take.
- **Arabic and Urdu screens read properly.** Scrolling messages on decoder-box screens were rows of
  empty boxes; the countdown, the Simple design's headings and the word for sunset were half in
  English; and Arabic headings were spaced apart letter by letter. English screens are unchanged.
- **The clock no longer shows the wrong second** — it repeated one and skipped the next about twice
  a minute.
- **The countdown wheel keeps the prayer's name** instead of shortening it, no longer spills across
  the prayer table, and on a screen too small for a readable wheel goes back to being a sentence.
  "Prohibited time" is written out again on the Simple design.
- **Text stays readable on any colour** — on a custom page colour on the Simple design, on the
  coloured buttons in the control panel, and where the sun used to drift behind the clock on a dark
  design.
- **An Iqamah change made over WhatsApp is no longer lost** when the timetable follows another one.
- **The setup screen on a Raspberry Pi shows its code again** — on Raspberry Pi OS Lite it drew no
  text at all.
- **A camera's private address is no longer written in full to a screen's log**, and uploaded
  pictures are served more defensively.
- Plenty of smaller fixes to the editor preview, the volunteer keypad and the timetable editor.

## 0.70.0

The Raspberry Pi release. A cheap computer behind a television is now a full screen — it shows the
timetable, plays your cameras, and is managed entirely from the dashboard — and the same release
brings cameras to browser screens, a second screen design, and lets the other OpenMasjid apps on
your box read your prayer times instead of being told them twice.

### Added
- **Raspberry Pi screens.** One command on a Pi running Raspberry Pi OS Lite, a setup code on the
  television, and that screen is yours. It draws the timetable **itself** — no desktop, no browser —
  and it opens your cameras **directly**, on your own network, so camera video never travels through
  the display server. That is what lets the display server live somewhere else entirely, in another
  building or in the cloud, while cameras stay smooth. It keeps itself up to date, keeps your
  wallpaper, logo and announcements on the Pi so a screen survives losing the network, renders Arabic
  properly, and uses the **masjid's** clock rather than the Pi's. A Pi 4 or newer is required.
- **A Raspberry Pi screen is managed from the dashboard, behind the gear on its card.** *Watch this
  screen* opens a live picture read out of the screen's own video memory — the only answer to "is
  that screen really showing today's times?" that does not depend on the screen agreeing that it is.
  You can also turn the television off, on demand or on a schedule each night; set the screen's
  timezone (the single most consequential setting on the board — a screen on the wrong zone shows
  every prayer time an hour out, confidently, with nothing anywhere saying so); force a resolution
  for a television that negotiates a bad one, with an automatic revert if the picture does not come
  back; reboot it, nightly at 3am by default; join it to Wi-Fi; update the system packages and this
  app together with one button; read a screen report with load, memory, temperature and a plain
  warning if the power supply is not keeping up; and open a console or a full terminal.
- **Screens that are a web page, instead of a decoder box (beta).** Any device with a browser — a
  smart TV, an old laptop, a tablet — pointed at a link. It shows the timetable, and it now plays
  **cameras and HDMI sources** too.
- **A second screen design, "Simple".** A plain flat page — a logo, clock and date column beside one
  banded prayer table, with larger names and times — modelled on the wall displays many masjids
  already have. Choose it per timetable; the themed design is now called **Modern** and stays the
  default.
- **Other OpenMasjid apps on your box can read your prayer times, and your logo.** Display owns the
  times, so nothing else has to be told them a second time and drift when you change an Iqamah. An
  app you install — **OpenMasjid Companion**, the one musallis add to their phones, is the first —
  reads the calculated Adhan times, your Iqamah times with every scheduled change and imported day
  already applied, Jumu'ah, the Hijri date, your timezone, and your masjid's logo so the icon on a
  musalli's phone is yours. Read-only, never leaves your own box, and OpenMasjidOS decides which apps
  are allowed to ask.

### Changed
- **The terminal on a Raspberry Pi screen is a root shell, deliberately.** It used to run as the
  screen's own limited account, which meant `sudo` did not work and `reboot` was impossible — a
  debugging window, not a terminal. It is now the whole machine, to match what the OpenMasjidOS
  dashboard already offers. Know what that means before using it: a stolen dashboard session is root
  on every screen the masjid owns. Nothing connects *to* a Pi — it dials out — the session's one-time
  code never reaches a browser, and the server expires it (60 seconds to claim, 10 idle minutes, one
  hour maximum). Nothing typed is ever logged.
- **Raspberry Pi screens need a Pi 4 or newer.** A Pi 3 could not keep up with a modern camera. A Pi
  3 screen already on a wall keeps working; a new install on one is refused rather than left
  crashing.
- **Announcement pictures are no longer softened.** A screen driven by a decoder box was being drawn
  at 1280 across and scaled up by the video encoder, which is what made a good poster look
  low-resolution on the wall. Screens are now drawn at their real size.
- **The full-screen announcement slideshow fills the wall**, including incorrect-parking alerts.
- **The WhatsApp log now tells you whether an announcement actually went out**, retries the ones that
  did not, and flags the ones the platform later admits it never delivered — instead of leaving a
  tick beside a message nobody received.

### Fixed
- **Prayer times were an hour wrong on the two nights a year the clocks change.** On the night the
  clocks go forward, a screen drawn between midnight and 2am showed every one of that day's prayer
  times an hour early — Fajr as 04:53 when it was really 05:53 — and the countdown and the Adhan
  pop-up went with it. Fixed, along with the countdown after Isha that skipped a day on the same
  night.
- **The printable month calendar contradicted the screens.** It ignored scheduled Iqamah changes
  entirely, so a masjid that had scheduled one printed the *old* times indefinitely; it ignored the
  "call the Adhan a few minutes later" setting; and it rounded the minute where the screens round
  down. It is now produced by the same code that draws the screens.
- **The prayer times widget on your own website showed two different times for the same prayer** —
  the card and the week table beside it disagreed.
- **Security, on Raspberry Pi screens.** Two ways an attacker who had already got into a screen's
  limited account could have taken the whole machine from there. Neither is reachable from outside
  the masjid's network, and neither needs anything from you — updating is enough.
- **Security, on the control panel.** A masjid whose OpenMasjidOS dashboard sits behind a redirect
  could have had its control panel claimed by anyone on the network.
- **A screen whose decoder keeps dropping in and out no longer floods your inbox.**
- **Editing one timetable while deleting another could write the change to the wrong one.**
- Many smaller fixes to Raspberry Pi setup, Wi-Fi, screen logs and the timetable editor.

## 0.69.0

### Added

- **Announce an Iqamah change to your congregation.** Any scheduled change can now be turned into a
  portrait **announcement image** — your masjid name and logo, the date it takes effect, and the whole
  timetable for that day with the changing prayers highlighted and the time each one replaces struck
  through. It follows the timetable's own theme, language and clock format, so it looks like your screens.
  Download it for the noticeboard, or have it **posted to a WhatsApp group automatically**, as far ahead as
  you like — down to the day itself. Add a change at the last minute and it goes out within a minute. Each
  change is announced once, with a preview of the exact message and a log of what was queued.
- **Add a scheduled Iqamah change from WhatsApp.** Message the masjid's number with `!display` and answer
  the questions — the date, a numbered list of prayers, the time for each — then send **save**. Nothing is
  written until you do, and the whole change is read back first. For when a screen needs fixing and you're
  nowhere near a computer. Times must say am or pm, and dates read month first (*9/1/2026*), always
  repeated back in words before anything is saved.
- **Intel Quick Sync** hardware encoding for self-hosted installs (`VIDEO_ENCODER=qsv`), which moves video
  encoding off the CPU on a box re-encoding several cameras at once. It falls back to the normal encoder
  and says why if the GPU isn't there, so it can't leave you with dark screens.

> WhatsApp needs to be set up in OpenMasjidOS, and only people an admin has authorised there can use it.
> Messages are **queued, not sent**: OpenMasjidOS spaces them out to protect the masjid's number from being
> blocked by WhatsApp, so delivery takes a few minutes and longer inside quiet hours. Nothing important
> depends on it — alerts still go by email and webhook.

### Changed

- **Light mode is properly light.** The theme lightened the cards but left the page background dark, so
  panels sat as grey rectangles on a near-black backdrop and the text on them was hard to read. The
  background, its glow and its pattern are all light now, and each of the nine wallpapers has a light
  version that keeps its colour. Headings, the masjid name and the clock follow whatever is behind them.
- Scheduled Iqamah changes that have already happened drop off the list a few days later, so it shows what
  is still to come. The change itself stays in effect.

### Fixed

- **A scheduled Iqamah change could not be added** — the entry vanished while you typed the date.
- **Security:** OpenMasjidOS replying with something that wasn't valid data was read as "the platform is
  down", which is the state that allows claiming the admin account without signing in — the recovery route
  for a genuinely dead platform. A reply is now treated as a reply.
- The app no longer waits forever on a platform or video server that accepts a connection and then goes
  quiet, so a stalled reply can't stop announcements or screen updates.
- A damaged `db.json` is kept aside instead of being replaced by an empty one, so a bad write can no longer
  take your whole configuration with it.

## 0.68.0

- **The prayer times on the timetable are a little larger.** The Adhan and Iqamah times are set
  about a tenth bigger than before, so they read more easily from the back of a hall. The prayer
  names, the columns and everything else on the screen are exactly as they were — only the times
  grew — and it applies to all three layouts.
- Nothing you have set up needs redoing, and there is nothing to configure for this.

## 0.67.0

- **New: "What's new" in the account menu.** OpenMasjidOS updates your apps quietly in the
  background, so nothing in the panel ever said the app had changed under you. The account
  button (top right) now opens the release notes for the version you are running — every
  release back to the first one — and it works with no internet, because the notes ship inside
  the app.
- **The "Iqamah times are changing" reminder is much harder to miss.** It used to be a quiet
  line in the masjid's own colours. It is now **red**, and it takes the left-hand part of the
  bottom band — the same strip your scrolling announcements use — with the announcements
  carrying on beside it behind a clear divider. Turn announcements off and the reminder simply
  takes the whole strip. Nothing above it shrinks any more (it used to claim a row of its own,
  so the prayer table and the Jumu'ah bar got smaller for the days a change was coming up), it
  stays up while announcement pictures are cycling, and the prohibited-time (zawāl) message
  still keeps the strip to itself when it appears.
- **Fixed: Arabic and Urdu text could come back with one character replaced by a black
  diamond.** A long save — a timetable carrying Arabic hadith text, Urdu labels or an Arabic
  masjid name — reaches the server in pieces, and a letter that happened to fall across the
  join between two of them was stored broken, permanently. Text is now reassembled before it
  is read, so the join can fall anywhere.
- **Fixed: a camera link starting `rtmp://` could be saved and then never play.** The app
  accepted the address but the video engine was not allowed to use that protocol, so *Test
  link* and *Most compatible (re-encode)* both failed while a plain relay of the same camera
  worked.
- **Development-channel updates now actually arrive.** If you had switched OpenMasjidOS to the
  Development channel you were never offered anything, because every dev build published under
  the same version number and image reference and the platform had no way to see that anything
  had changed. **Stable was unaffected throughout**, and remains the channel to stay on for the
  screens people read in the masjid.
- Some hardening you won't see: the volunteer page and the printable calendar, previews and CSV
  exports now send the same browser-security headers as the rest of the panel, and the
  wrong-clock check knows what "too old to be believable" means as of this release.
- Nothing you have set up needs redoing.

## 0.66.1
- **Nothing on your screens changes in this release.** No new features and nothing to set up
  again: timetables, cameras, HDMI sources, schedules, the volunteer page and the website
  widget are all exactly as they were, so there is no hurry to take this one.
- **New: a development channel.** OpenMasjidOS → Update channel can now follow changes as they
  are made, if you ever want to try something before it reaches everyone. **Stable is the
  default and the one to stay on** for the screens people actually read in the masjid.
- The project's own description was brought up to date. It had fallen a long way behind and
  never mentioned two things this app has been able to do for a while: putting your prayer
  times on your masjid's own website as a live card, and printing a whole month's timetable as
  a calendar you can save as a PDF.
- Underneath, releases are built and labelled more carefully, so a development build can never
  reach the stable channel your masjid installs from.

## 0.66.0
- **Security: a single request from anyone who could reach the control panel could stop the
  app.** No password needed, and it worked over and over — every screen in the building would
  go dark for as long as someone kept doing it. Closed.
- **A screen could keep showing a frozen clock and out-of-date Iqamah times indefinitely,
  while the panel still reported it healthy.** Screens now notice, dim themselves and mark a
  red bar on the screen so nobody trusts the times by mistake, the panel badges them "Times
  out of date" with how long ago it froze, and you get an alert.
- **If the clock on the machine is wrong** — a flat battery, or it booted with no internet —
  the screens now say so instead of showing confident, wrong prayer times.
- A damaged session file could have let someone sign in as you. It now refuses instead.
- Your sign-in is no longer sent unprotected when you open the panel over HTTPS.
- The release pipeline is pinned end to end (each build step to an exact verified version, base
  images by digest), and the automatic tests now actually run before a release can ship.
- Nothing you have set up needs redoing.

## 0.62.0 – 0.65.0 (withdrawn)
- **These releases added Raspberry Pi display nodes, and that feature has been withdrawn.**
  If you set a screen up as a Pi node, point an RTSP decoder at that screen's link again.
  0.66.0 and later deliberately do not include it.

## 0.61.0
- **One hadith for the whole salah, instead of a rotation.** The during-prayer screen used to
  cycle through every eligible hadith and alternate languages; it now shows a single hadith for
  the whole prayer, picked for that occurrence — from the ahadith targeted to that prayer if
  there are any, otherwise from the general ones. It stays put for the whole window but varies
  day to day.
- **Arabic and English together**, Arabic on top and a little larger, with the citation
  underneath both — rather than showing one language then the other.

## 0.60.0
- **Iqamah changes are now a schedule, not one day at a time.** Instead of editing single
  dates, you set "from this date, the times are these" and they hold until the next change —
  each prayer carrying forward on its own. That is how masjids actually change iqamah: a few
  times a year, then it stays. CSV import is still there for masjids that set every day.
- **Friday never shows "Dhuhr" on the countdown ring.** It counts to the Dhuhr adhan (labelled
  Jumu'ah), then the 1st jamā'ah, then the 2nd, then Asr — mirroring the weekday flow. Inside
  the prohibited window it keeps the red styling but reads "until Jumu'ah adhan".
- The bottom-of-screen heads-up announces scheduled changes too, and you can confirm one early
  with the preview date picker.

## 0.59.0
- **Check a future day now.** The editor's preview always rendered today, so an Iqamah change
  set for a future date never appeared there and looked as though it had not saved. You can now
  set a **Preview date** and see the screen exactly as it will look that day. (The change always
  did apply correctly on the day itself.)
- Fixed: an invalid stored time zone could blank the whole display instead of falling back.
- Fixed: masjids on the far side of the world (UTC+13/+14) could see the widget's day — and its
  Iqamah override — off by one.

## 0.58.0
- The admin panel now matches OpenMasjid Donations and Kiosk exactly: the backdrop stays the
  dark gradient in both themes, a light custom wallpaper flips the text dark so it stays
  readable, and the account button is the shared glass circle with an accent ring.

## 0.57.1
- Fixed: the account button was a rounded square. The sibling apps use a circle with an accent
  ring, and it is one again.

## 0.57.0
- A tint is laid over a custom wallpaper photo so the dashboard reads clearly on top of it — a
  bright wallpaper used to wash the content out.
- The account button is an accent-tinted chip, matching the OpenMasjidOS profile button.

## 0.56.0
- **Per-day Iqamah changes are a calendar now.** Pick a month, tap a day, set that day's times
  — no more scrolling a 365-row list after a CSV import. Days with a change are dotted. This
  replaces both the flat list and the monthly table.
- **Maghrib is always calculated from sunset** and can no longer be set per day, because a
  fixed clock time cannot track a sunset that moves all year. Its "minutes after Adhan" offset
  stays editable even when a yearly CSV is loaded, and CSV import now discards any Maghrib
  column. This reverses the approach taken in 0.55.0.

## 0.55.0
- A per-day Iqamah time could be written as a signed offset from that prayer's adhan ("+5",
  "-3") instead of a fixed clock time, so Maghrib could track sunset. Replaced in 0.56.0 by
  handling Maghrib properly.

## 0.54.0
- **New setting: whether the volunteer page is reachable over remote access** (on by default).
  Turn it off and the volunteer page stays on your local network only. Its own address is
  unaffected either way.

## 0.53.0
- **The volunteer page works over remote access.** It used to live only on its own port, which
  the OpenMasjidOS tunnel never reached, so a volunteer had to be on the masjid wifi. It is now
  also served under `/volunteer` on the control-panel address, so it works from anywhere remote
  access reaches. Its own local address stays for a clean link on the network.
- Settings shows the public address alongside the local one when remote access is on.

## 0.52.0
- **The Friday ring counts down to Jumu'ah, not Dhuhr**, and never shows Dhuhr on a Friday. A
  Jumu'ah only takes over the ring if it falls no later than the next non-Dhuhr prayer, so a
  mistyped evening time cannot shadow Asr or Maghrib.
- **New: tell the congregation before Iqamah changes.** A line appears in the bottom band a
  chosen number of days beforehand — "From Friday, Dhuhr will be at 1:30 PM and Asr will be at
  5:30 PM". It sits above the scrolling ticker and shows even when the ticker is off. It only
  fires for a deliberate change, so an unedited full-year template never announces anything.

## 0.51.0
- **The during-prayer screen is now a three-way choice**: keep showing the times, show a
  hadith, or go completely black.
- **Iqamah changes on specific dates** got a streamlined editor — pick a date, set only the
  times that differ, Add. It shares one year of data with the CSV import and the monthly table,
  so none of them overwrite each other.
- Arabic on the hadith screen now fills the card instead of sitting in a narrow column; long
  ahadith were wrapping far too early because Arabic vowel marks were being counted as letters.
- Uploaded pictures are converted to a clean PNG in your browser, and the server checks the
  real file contents — a mislabelled or WebP image used to render blank.
- The "?" help tooltips can no longer be clipped by a scrolling panel.

## 0.50.0
- **On Fridays the ring counts down to Jumu'ah** — the 1st, then the 2nd, then Asr. The daily
  table still shows Dhuhr through midday; only the ring changes. The upcoming Jumu'ah is
  highlighted in the website widget too.
- **Prohibited time is now unmistakable**: the ring itself turns red and pulses about once a
  second, next to the red "Prohibited time" label. It always takes precedence over a Jumu'ah
  countdown.

## 0.49.0
- Fixed: between Sunrise and Dhuhr the countdown ring showed a full circle, as though Dhuhr
  were imminent, all morning. It now fills gradually from Sunrise.

## 0.48.0
- **Choose your own gold accent** — the colour used for Arabic prayer names, Jumu'ah and the
  next-prayer highlight. With the primary accent and the text colour, every accent colour on
  screen is now yours to set, which helps a lot on a custom background.

## 0.47.0
- The editor's live preview moved to a collapsible column on the right, so the settings get the
  full height and width. There is a "Hide preview" toggle, and narrow screens stack it below.

## 0.46.0
- **The timetable editor is a full-screen editor** in its own browser tab, instead of one
  cramped column. Live preview pinned across the top, six category tabs down the left (General,
  Salah times, Appearance, During prayer, Announcements, Sharing & print), settings grouped into
  clear cards, and a "?" help badge on every field explaining it in plain language.

## 0.45.0
- **Arabic for all 19 built-in ahadith**, fully vocalized and transcribed verbatim from the
  source. The during-salah card shows Arabic then English.
- **Each hadith can be limited to specific prayers** — the 'Asr ones show only after 'Asr, and
  so on. Leave it empty and it shows after any prayer. Works for the built-ins and your own.

## 0.44.0
- Ships the security fix that closed an unauthenticated admin takeover through first-run setup
  when single sign-on is in use. It had landed after 0.43.0 was built, so no released image
  carried it until now.

## 0.43.0
- **A built-in library of about 19 ahadith on the virtue of Salāh**, shown during prayer out of
  the box on new displays, each with its source citation. Turn any of them off individually, and
  add your own alongside them.

## 0.42.0
- **Per-prayer Adhan delay**, for masjids that call the Adhan a few minutes after the
  astronomical time. The displayed Adhan, any "minutes after Adhan" Iqamah, the countdown and
  the prohibited-time notice all shift with it; Sunrise and the sun and moon stay on the true
  times.
- **New: a brief "it's time for salah" pop-up** when each Adhan arrives, over the normal layout.
  Off by default, and you set how many seconds it stays.
- **The ticker scrolls smoothly on hardware decoders.** It used to move, stop, move — the app
  sent a one-second burst of frames that the decoder played then stalled on. Software players
  hid it; real decoders did not.
- Fixed: on the light theme the ticker text was hardcoded white and unreadable.

## 0.41.0
- The landscape slideshow now shows the full portrait layout as the left column with the
  cycling image filling the right.
- **Prohibited (zawāl) time is no longer a full-screen takeover.** The next-prayer ring reframes
  as a red "Prohibited time" notice counting down until the Dhuhr Adhan, and the rest of the
  screen stays visible.
- A prayer stops being highlighted once its window ends — Fajr un-highlights at Sunrise.
- The website widget uses your uploaded masjid logo.

## 0.40.0
- **The website widget is now interactive.** Two cards that sit side by side on a wide embed and
  stack on a phone: a "today" card with the masjid name, date, a live next-prayer countdown and
  the day's Adhan/Iqamah table including Jumu'ah, plus a week table with Prev / week picker /
  Next where clicking any day loads it into the card.
- The Jumu'ah times are evenly spaced along the bottom bar in both orientations.
- On the announcement slide the image fills the top with the clock and next-prayer ring beneath.

## 0.39.0
- Custom background photos are treated properly: no geometric pattern laid over your photo, and
  a stronger scrim so the text stays readable.
- **Portrait reworked** — the clock and the ring sit side by side so the prayer table gets more
  height, and the Jumu'ah bar no longer collides with the Arabic text.
- **New: set the video bitrate per resolution** (720p / 1080p) if you want to raise or lower
  what the stream uses. Blank keeps the defaults.
- When a yearly CSV is loaded, the manual per-prayer Iqamah rules are greyed out, because the
  CSV overrides them. Clearing the CSV re-enables them.

## 0.38.0
- **Sharper picture**: the timetable bitrate more than doubled, which is nearly free because the
  screen is almost still.
- **Arabic ahadith render cleanly.** Punctuation like quotes and brackets used to come out as
  empty boxes; the app now ships a Naskh face that covers Arabic, Latin punctuation and the ﷺ
  ligature in one font.
- **New: show the prohibited-time notice as a red scrolling message** along the bottom instead
  of a full-screen notice.
- The prayer table moved to the left and the countdown ring to the right, and the ring now reads
  "1 hour 15 minutes" style text instead of only minutes.

## 0.37.0
- **One faithful on-screen design** replaces the multi-layout system: brand and location top
  left, live clock top right, a circular next-prayer countdown ring with the Arabic and English
  name, the bilingual prayer table with the active prayer highlighted, and a Jumu'ah bar across
  the bottom.
- **New "Parchment" light theme**, with the glass and clock made theme-aware so cards read
  correctly over a bright background.
- **New: a location line** under the masjid name, and a toggle to hide the name for a logo-only
  header.
- Fixed: the editor preview ignored CSV-imported per-day times and showed the rule times instead.

## 0.36.0
- The display was rebuilt out of composable panels — header, clock, prayer table and a Jumu'ah
  box — so the three layouts (Columns, Sidebar, Spotlight) are arrangements of the same pieces.
  Portrait stacks them, and the carousel still rotates them to avoid burn-in.
- **New: turn the sun and moon off** if you would rather a plain sky.
- The per-day Iqamah editor warns before manual edits overwrite times you imported by CSV.

## 0.35.0
- Fixed: the ﷺ symbol showed as an empty box in ahadith. The app now ships a verified static
  Arabic font rather than relying on the system's variable one.
- **Fixed: Excel broke every Iqamah CSV upload.** Excel reformats dates to "1-Jan", which the
  importer rejected. Month names in several forms are now accepted.
- February in the year editor is leap-aware.
- The Jumu'ah times sit under Isha as a thin gold line, each labelled "1st Jumu'ah", "2nd
  Jumu'ah".

## 0.34.0
- **Jumu'ah shows every day as its own gold strip**, numbered when there is more than one, and
  the daily table always shows the five daily prayers. Previously Jumu'ah appeared only on
  Fridays, where it replaced the Dhuhr row.

## 0.33.0
- Fixed the countdown skipping a second or two every 15–20 seconds. Each frame is now rendered
  well within its budget, and the encoder is never restarted, so the decoder never reconnects.

## 0.32.1
- Fixed: a hadith could show a single empty box mid-line. Pasted source text carried invisible
  direction marks and curly quotes the Arabic font has no glyph for; text is now cleaned before
  it goes on screen.

## 0.32.0
- A new Display app logo throughout — dashboard, sign-in, empty states, the volunteer page, the
  favicon and the App Store icon.

## 0.31.2
- Fixed: the copied widget link could open an empty page when the panel was reached over HTTPS,
  because the link was built with the wrong scheme and port. It is now built from the address you
  are actually on.

## 0.31.1
- **Fixed: the public widget link could open a different app.** The platform's tunnel does not
  route per-app paths yet, so the link fell through to whichever app owned the hostname. The app
  now checks that the public link really reaches this app before advertising it, and falls back
  to your local link with a note if it does not.

## 0.31.0
- **The control panel is served over HTTPS** through the platform's TLS proxy. That gives it a
  secure context, which is what "Copy" on the widget embed code needs, and lets the sign-in
  cookie be marked secure. The plain address stays available as a fallback.
- Copy also works on the plain address now, via a fallback for browsers outside a secure context.

## 0.30.0
- **New: an embeddable website widget.** Turn it on for a timetable and you get an `<iframe>`
  snippet for your masjid's own website — a self-contained prayer-times box, right-to-left aware,
  refreshing itself. It uses your public address when remote access is on, otherwise your local
  one.
- **Two or more Jumu'ah times** now read as "Jumu'ah 1", "Jumu'ah 2" instead of being mistaken
  for one Jumu'ah's Adhan and Iqamah.
- Fixed: Arabic in ahadith showed as empty boxes, because modern Arabic fonts ship in a form the
  app was not matching. Arabic shows for 10 seconds, then English, and long ahadith shrink to fit
  instead of overflowing.

## 0.29.0
- **Fixed: you could be locked out of the panel entirely** after an OpenMasjidOS backup or
  restore, especially onto a new machine — single sign-on was still configured but unreachable,
  and setting a local password was refused. A local password is now always available as a
  recovery, and the first-run screen leads with it (plus a "Retry sign-in" button) when the
  platform cannot be reached, instead of looping silently.

## 0.28.0
- 4K support is removed. It strained the render and encode pipeline and the benefit on a wall
  display is marginal. Anything set to 4K is moved back to 1080p automatically, and the countdown
  and clock fixes from 0.27.x are kept.

## 0.27.1
- Fixed: the countdown jumped down by two seconds at a time whenever a frame took longer than a
  second to draw.

## 0.27.0
- **Fixed: the clock could read up to a minute fast.** It was rounding the minute rather than
  flooring it, so 10:53:40 showed as 10:54.
- 4K streams were made reliable by rendering at 1080p and letting the encoder scale up — a native
  4K frame was far too heavy to redraw every second, so the stream often never started.

## 0.26.0
- 4K (2160p) added as a picture-quality option for timetables and sources. 1080p stayed the
  default. Removed again in 0.28.0.

## 0.25.0
- The OpenMasjid crescent-and-dome logo replaces the old brand mark across the dashboard,
  sign-in, empty states, the volunteer page and the favicon, and themes itself light or dark.
- **The printable calendar fits on one page** for any month, 4 to 6 weeks, without rows splitting
  across pages.
- **Ahadith now hold Arabic and English per item**, with the Arabic above the English.
- **New: a full-screen countdown for the last minutes before each Iqamah** ("please line up").
- The scrolling ticker is hidden while a full-screen notice is showing.

## 0.24.0
- **The printable monthly sheet is a real calendar grid** — weeks as rows, Sunday to Saturday
  columns, every prayer's Adhan and Iqamah in each day cell, the Friday column highlighted in
  gold with a Jumu'ah callout, and your masjid logo and name in a branded header. It prints
  landscape and keeps its shading through "Save as PDF".

## 0.23.0
- A maintenance release with no notes of its own.

## 0.22.0
- **Fixed a highlight bug**: once a prayer's Adhan had passed but its Iqamah had not, the screen
  moved on to the next prayer. It now stays on that prayer and the countdown reads "Iqamah in".
- **New: ticker scroll speed** from 1 to 10.
- AM/PM is uppercase everywhere, and the dashboard gained a live clock in the top-left corner.

## 0.21.0
- Licensing put in order: an SPDX header on every source file, the licence recorded in the app
  manifest, and — as the AGPL requires — a **"Source code (AGPL-3.0)" link in the account menu**
  pointing at the exact version you are running.
- The sign-in cookie can be marked secure when the panel is served over HTTPS.

## 0.20.8
- The project moved to the OpenMasjid-Solutions organisation. No change to how the app works.

## 0.20.7
- A release cut purely to publish an image that could be pinned by digest, so an install can be
  tied to exact content rather than a movable label.

## 0.20.6
- Security hardening: a warning when a secret would be stored in the clear, and the uploaded-image
  serving path sandboxed.

## 0.20.5
- **Fixed the real reason single sign-on and notifications never worked.** The platform passes its
  credentials by writing them to a file that only fills in `${...}` placeholders — and this app's
  compose file never referenced them, so the container never saw any of them. Both features were
  silently disabled. Updating the app pulls the corrected file and the credentials finally arrive.

## 0.20.4
- The notification test now prints exactly which of the three platform credentials is missing,
  rather than collapsing them into one message.

## 0.20.3
- The notification guidance now tells you to update OpenMasjidOS itself first, then the app —
  which matched the real cause of undelivered alerts (a stale platform, not a reinstall).

## 0.20.2
- **No decoder IP to enter any more.** Offline detection now uses what the app already knows —
  whether a screen is pulling its stream — so there is nothing to fill in. A screen that stops
  pulling for 90 seconds raises an alert, and a screen set to Off is never called offline. A
  platform outage cannot mark every screen offline at once.

## 0.20.1
- **New: "Send a test notification"** in Settings → Notifications. It sends a real alert and turns
  the result into one clear sentence — missing credentials, notifications not enabled, the platform
  address unreachable from the container, permission not granted, and so on.

## 0.20.0
- **New: alerts when a screen goes offline**, relayed through OpenMasjidOS to whatever webhook
  your masjid has configured. The app never sees the webhook address.

## 0.19.1
- Fixed: "Test connection" always failed with an option error, because the bundled encoder is an
  older build that does not accept one of the flags used.

## 0.19.0
- **New: "Test connection" for a camera.** It really connects and reads a frame, trying TCP then
  UDP, and reports what actually happened — wrong password, certificate problem, wrong port — with
  any username and password removed from the message.

## 0.18.1
- Fixed RTSPS cameras: a flag added in 0.15.0 is not accepted by every encoder build and broke the
  camera transcode.
- The low-bandwidth mode from 0.17.0 is removed; the case that prompted it turned out to be a
  network configuration issue rather than the app.

## 0.18.0
- **New: Duplicate a timetable.** A full copy, including its uploaded background, logo and
  announcement images, so a near-identical screen is one tweak instead of a rebuild. Deleting the
  original never affects the copy.

## 0.17.0
- A low-bandwidth mode for screens reached over a slow off-site link. Removed again in 0.18.1.

## 0.16.0
- The colons on the main clock blink once a second, like a digital clock.
- **The accent colour can come from your wallpaper** automatically, so the screen harmonises with
  a background photo unless you pick a colour yourself.
- Fixed: replacing a wallpaper or logo appeared to do nothing, because the new file reused the old
  name. A replacement now shows up everywhere immediately.

## 0.15.0
- **New "Spotlight" layout** — a slim top bar, a large hero card focused on the next prayer with a
  progress bar, and the day's prayers as a ribbon along the bottom.
- **Secure (RTSPS) and UniFi cameras supported**, including UniFi's secure stream links. The source
  dialog explains how to enable RTSP in UniFi Protect.

## 0.14.1
- Fixed: the Adhan column and the column headers washed out to unreadable grey over a busy light
  photo. Those shades are now solid rather than semi-transparent.

## 0.14.0
- Brought into line with the platform's identity-bound single sign-on, so the app proves its own
  identity when it checks who you are. On an older platform that cannot issue it a credential,
  single sign-on simply stays off and the app's own password is used.

## 0.13.0
- **Text colour control**: Auto, Light, Dark or any colour you choose. On Auto, if your background
  photo is light enough that pale text would wash out, the app measures the photo and switches to
  dark text.
- A bigger masjid name in the sidebar layout that shrinks rather than overflowing.

## 0.12.1
- The editor preview now cycles through the layouts while "Rotate layouts" is on, so you can see
  what the screens do. The screens themselves always rotated correctly.

## 0.12.0
- Security hardening from an audit: sign-in sessions are bound to what they are for, so a
  volunteer's session can never be replayed as an admin one (everyone signs in once more after
  this update); repeated failed sign-ins are throttled and locked out on both the admin and
  volunteer pages; camera links are restricted to streaming addresses only.
- **Fixed: on Fridays the countdown targeted astronomical Dhuhr rather than the Jumu'ah time.**
- Fixed: an invalid time zone no longer blanks the display, and announcement images are contained
  in a 16:9 frame instead of being cropped.

## 0.11.0
- The ticker scroll was moved into the encoder, which made it smooth and removed the picture
  corruption some decoders showed. Messages are now clearly separated by a gold bullet.

## 0.10.0
- **New: enter your own Fajr and Isha angles** for a custom calculation method.
- Hanafi became the default Asr opinion for new timetables.
- The announcement slideshow pushes the timetable into a sidebar and shows the image sharp beside
  it, instead of taking over the background.
- **New: a monthly grid for the yearly Iqamah times**, so no CSV round-trip is needed.

## 0.9.0
- **New: an image announcement slideshow.** Upload images that cycle as the backdrop while the
  prayer times stay readable on top, on a timer, within an optional daily window.
- **New: a scrolling text ticker** for short messages, each with its own daily window.
- Time zone is a dropdown labelled by abbreviation (EST, PDT, PKT…).

## 0.8.1
- Every prayer card's big time sits at a fixed height, so Sunrise lines up with the rest.
- The clock and headings use a clean sans face matching the rest of OpenMasjidOS.
- A custom wallpaper fully replaces the built-in one instead of being layered over it.
- **New: nudge the Hijri and Gregorian dates by ±days** for local moon sighting.

## 0.8.0
- Prayer cards show the **Iqamah (jamā'ah) time prominently** with the Adhan small underneath —
  that is the time the congregation cares about.
- **New: a PIN-gated mobile volunteer page** on its own address. A volunteer sees every screen and
  taps to switch what each shows, with no admin login. Off by default; enable it and set a 4–8
  digit PIN in Settings. Only volunteer functions are served there, never the admin ones.

## 0.7.2
- The countdown ticks live in every layout, seconds no longer overlap the dates in the split
  layout, and there is a toggle for the calculation-method footnote.
- **The timetable editor opens as a full page in its own tab**, with room to work, a sticky Save
  bar and the same live preview and click-to-rename.

## 0.7.1
- The sun was toned down to a soft warm orb, and sign-out and the light/dark toggle moved into a
  **top-right account menu** that also links to Settings and shows the version.

## 0.7.0
- A reworked sun with a warm corona and light falling onto the glass panels; the moon gets a glow.
- **New: show seconds on the clock.**
- **New: upload your own masjid logo** per timetable.
- **New: click a prayer name, the masjid title or the footer in the preview to rename it.**
- **New: import a whole year of Iqamah times as a CSV**, with an example template to edit,
  export and clear.

## 0.6.3
- Timetable frames are drawn on a background thread. Drawing them on the main one pegged a core on
  a small machine, made streams take minutes to start or never appear, and left the panel sluggish.

## 0.6.2
- Fixed: the timetable could stop publishing entirely because the font selection had excluded the
  base Latin font, leaving the renderer stuck.

## 0.6.1
- **Fixed: the container could die at random.** When the encoder exited, an unhandled error on its
  pipe crashed the whole app.
- Fixed streams failing to start because the heavy blur effects added in 0.6.0 starved the
  encoder, and prayer card times overlapping.

## 0.6.0
- **A sun or moon arcs across the sky** by your local time and casts its glow onto the glass panels.
- The split layout was rebuilt with a dense prayer list on the left and a big countdown on the right.
- **New: rotate the layouts every 15 minutes** to avoid burn-in on a TV.
- Shia calculation methods were removed; stored values move to MWL.

## 0.5.1
- Timetables saved before 0.5.0 are filled in with sensible defaults on load, so upgrading never
  silently hides the dates, countdown or logo.

## 0.5.0
- The on-screen timetable was redesigned in the OpenMasjidOS glass style, with three layout presets
  and per-element toggles.
- **New: a custom background image** per timetable, frosted behind the glass.
- **New: a live editor** with a real preview that updates as you type, a colour picker and an
  address lookup link.

## 0.4.1
- Fixed: screens could not stream at all, because the bundled RTSP server shipped with a
  configuration that had no catch-all path, so nothing could publish.

## 0.4.0
- **Everything runs in one container now** — the panel, the renderer and the RTSP server — so there
  is one thing to install and update.
- **No server address to enter.** Each screen's link is built from the address you opened the panel
  with.
- **OpenMasjidOS integration**: the panel can follow your dashboard's theme and wallpaper, and sign
  you in with your dashboard login, verified server to server. It still works standalone.

## 0.3.0
- The panel follows your device's light or dark preference by default, with wallpaper presets
  mirroring OpenMasjidOS and an optional custom image.
- **New: 720p/1080p per camera or HDMI source.**

## 0.2.0
- **Install is one click.** Every setting moved into the app: you create the admin password on
  first run and set up your masjid details, screens, cameras and schedules inside, saved to the
  data volume.

## 0.1.0
- **The first release.** One small computer becomes the control room for every TV in the masjid.
  Each screen gets a stable RTSP link you point a decoder at once, and you choose what it shows —
  a themed prayer timetable calculated on the device, a camera, or an HDMI source — from a phone
  or computer, with weekly scheduling.
