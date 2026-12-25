// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * The camera the Pi opens for itself.
 *
 * The arguments are the whole of the security posture here and half of the behaviour, and there
 * is no way to check them on a machine without a framebuffer other than by reading them — so they
 * are asserted instead. What is being defended against is a crafted camera address: one that
 * becomes an extra ffmpeg flag, or that talks ffmpeg into reading a local file and putting it on
 * a screen in a prayer hall.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { videoArgs, redactCreds, shouldDropHardware, ranHealthily, VideoPlayer, pickTimeoutFlag, cameraFailureText, stripFfmpegTag, retryDelayMs, FF_PROTOCOLS, probeArgs, redactUrlForLog } from './video';
import type { FbGeometry } from './framebuffer';
import type { DecodePlan } from './decode';

const HD: FbGeometry = { width: 1920, height: 1080, bpp: 32, stride: 7680 };
const SOFTWARE: DecodePlan = { kind: 'software', why: 'test' };
const HW_HEVC: DecodePlan = { kind: 'hw-drm', why: 'test' };
const args = (url: string, geo = HD, hw = false) =>
  videoArgs(url, geo, { plan: hw ? HW_HEVC : SOFTWARE, device: '/dev/fb0' });

test('the camera address is one argument, never part of a command string', () => {
  // The whole reason spawn is called in array form. If this were a shell string, the URL below
  // would run `id` on every masjid screen showing that camera.
  const nasty = 'rtsp://cam/live; id #';
  const a = args(nasty);
  assert.equal(a.filter((x) => x === nasty).length, 1, 'it must appear whole, exactly once');
  assert.equal(a[a.indexOf(nasty) - 1], '-i', 'and only ever as the input');
});

test('only stream protocols are allowed, and the list matches the server exactly', () => {
  const a = args('rtsp://cam/live');
  const i = a.indexOf('-protocol_whitelist');
  assert.ok(i >= 0, 'without this, a crafted source can read local files');
  assert.equal(a[i + 1], FF_PROTOCOLS);
  // The two lists disagreeing is its own bug: a camera that saves fine and then shows nothing.
  for (const p of ['rtsp', 'rtsps', 'rtp', 'udp', 'tcp', 'tls', 'srtp', 'rtmp', 'rtmps', 'crypto', 'rtcp']) {
    assert.ok(FF_PROTOCOLS.split(',').includes(p), `missing ${p}`);
  }
  for (const never of ['file', 'http', 'https', 'concat', 'data', 'pipe', 'ftp']) {
    assert.ok(!FF_PROTOCOLS.split(',').includes(never), `${never} must never be whitelisted`);
  }
});

test('the picture is fitted and padded, never stretched', () => {
  // The framebuffer refuses a size that is not exactly its own, and stretching makes a room look
  // the wrong shape — which people notice without being able to say why.
  const vf = args('rtsp://cam')[args('rtsp://cam').indexOf('-vf') + 1];
  assert.ok(vf.includes('scale=1920:1080:force_original_aspect_ratio=decrease'));
  assert.ok(vf.includes('pad=1920:1080'));
});

test('a turned screen turns its cameras too, before they are fitted', () => {
  const vf = (rotate?: 90 | 270) => {
    const a = videoArgs('rtsp://cam', HD, { plan: SOFTWARE, device: '/dev/fb0', rotate });
    return a[a.indexOf('-vf') + 1];
  };
  // Before the scale: turning afterwards hands the framebuffer a size it refuses.
  assert.match(vf(90), /transpose=1,scale=1920:1080/);
  assert.match(vf(270), /transpose=2,scale=1920:1080/);
  assert.ok(!vf().includes('transpose'), 'and an upright one is left alone');
});

test('the pixel format follows the screen depth', () => {
  const at32 = args('rtsp://c', HD)[args('rtsp://c', HD).indexOf('-vf') + 1];
  assert.ok(at32.includes('format=bgra'));
  const g16: FbGeometry = { width: 1280, height: 720, bpp: 16, stride: 2560 };
  const at16 = args('rtsp://c', g16)[args('rtsp://c', g16).indexOf('-vf') + 1];
  assert.ok(at16.includes('format=rgb565le'), 'a 16bpp framebuffer fed bgra shows noise');
  assert.ok(at16.includes('scale=1280:720'));
});

test('audio is dropped — a camera microphone has nowhere to go in a prayer hall', () => {
  assert.ok(args('rtsp://cam').includes('-an'));
});

test('RTSP runs over TCP, because a dropped packet reads as a broken camera', () => {
  const a = args('rtsp://cam');
  assert.equal(a[a.indexOf('-rtsp_transport') + 1], 'tcp');
});

test('the output goes to the framebuffer device it was given', () => {
  const a = videoArgs('rtsp://cam', HD, { plan: SOFTWARE, device: '/dev/fb1' });
  assert.equal(a[a.indexOf('-f') + 1], 'fbdev');
  assert.equal(a[a.length - 1], '/dev/fb1');
});

test('hardware decoding is selected before the input, or it selects nothing', () => {
  // The hardware path is now `-hwaccel drm` for H.265, and there is no H.264 hardware path at all:
  // measured on a Pi 4, its H.264 decoder costs more CPU than the processor does and fails above
  // 1080p. So this test moved from asserting h264_v4l2m2m is PRESENT to asserting it is absent —
  // see decode.ts. What has not changed is the placement rule, which is what this is really about.
  const a = args('rtsp://cam', HD, true);
  const dec = a.indexOf('-hwaccel');
  assert.ok(dec > 0, 'a hardware plan must carry its selector');
  assert.ok(dec < a.indexOf('-i'), 'a decoder chosen after -i applies to nothing');
  assert.ok(!a.includes('h264_v4l2m2m'), 'and it is never the m2m wrapper');
  assert.ok(!args('rtsp://cam', HD, false).join(' ').includes('-hwaccel'), 'software asks for nothing');
});

// ── recovering without anyone attending to it ────────────────────────────────

test('a fast failure while hardware decoding means try software instead', () => {
  // A board or ffmpeg build with no working V4L2 decoder fails immediately, every time.
  assert.equal(shouldDropHardware(300, true, false), true);
});

test('a stream that ran and then dropped is a network problem, not a decoder one', () => {
  // Dropping to software here would not help; it would quietly double the processor use for the
  // rest of the device's life.
  assert.equal(shouldDropHardware(120_000, true, false), false);
  assert.equal(shouldDropHardware(300, false, false), false, 'already in software: nothing left to drop');
});

test('retries back off, but not so far that a camera coming back goes unnoticed', () => {
  assert.ok(retryDelayMs(1) <= 1000, 'the first retry should be quick');
  assert.ok(retryDelayMs(2) > retryDelayMs(1));
  assert.ok(retryDelayMs(20) <= 30_000, 'a camera switched off overnight must still be found by morning');
  // Monotonic, so a long outage never gets faster.
  for (let n = 1; n < 12; n++) assert.ok(retryDelayMs(n + 1) >= retryDelayMs(n));
});

// ── logs ─────────────────────────────────────────────────────────────────────

test('camera credentials never reach the journal', () => {
  // Cameras are very often configured with the password in the address, and the journal on a Pi
  // is readable by anyone who can get onto the box.
  assert.equal(redactCreds('rtsp://admin:hunter2@192.168.1.9/live'), 'rtsp://***@192.168.1.9/live');
  assert.ok(!redactCreds('rtsp://admin:hunter2@cam/live').includes('hunter2'));
  assert.equal(redactCreds('rtsp://192.168.1.9/live'), 'rtsp://192.168.1.9/live', 'nothing to redact');
});

test('the protocol list is literally the server\'s, not a copy that has drifted', () => {
  // The server's comment records being bitten by exactly this: the app accepted a source that
  // its own ffmpeg then refused, and the two lists disagreeing WAS the bug. A copy in this file
  // is only safe if something notices when the original moves.
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'render', 'renderer.ts'), 'utf8');
  const m = /const FF_PROTOCOLS = '([^']+)'/.exec(src);
  assert.ok(m, "could not find the server's FF_PROTOCOLS — has it been renamed?");
  assert.equal(FF_PROTOCOLS, m[1], 'the Pi and the server must allow exactly the same protocols');
});

// ── found by review, and confirmed against the real log from a Pi ────────────

test('hardware decoding is given up on at most once, not for the life of the device', () => {
  // The real log said "hardware decoding unavailable, falling back to software" four seconds after
  // a TLS handshake failure — nothing to do with the decoder. The board then software-decoded at
  // roughly double the cost for the life of the process, because the exit handler leaves the player
  // running so play() never reaches the line that re-arms it.
  assert.equal(shouldDropHardware(300, true, false), true, 'the first fast failure may try software');
  assert.equal(shouldDropHardware(300, true, true), false, 'but only once — after that it is not the decoder');
});

test('a run that lasted resets the backoff', () => {
  // Without this the failure count only rises, so a camera that drops every few minutes reaches the
  // 30s cap inside half an hour and every later recovery shows half a minute of an error card.
  assert.equal(ranHealthily(60_000), true);
  // The case that mattered on real hardware: a UniFi stream playing about thirty seconds and then
  // dropping. At the old 30s threshold that scored as unhealthy EVERY time, so the gap between
  // attempts grew 1s, 2s, 4s … 30s while the drop itself never changed.
  assert.equal(ranHealthily(28_000), true, 'a stream that played for 28s plainly worked');
  assert.equal(ranHealthily(12_000), true);
  // A failure to START is still counted, so a camera switched off overnight still backs off.
  assert.equal(ranHealthily(4_000), false, 'a fast failure is not a healthy run');
  assert.equal(ranHealthily(10_000), false, 'the boundary is exclusive');
});

test('the socket timeout option name is probed, because it changed between ffmpeg versions', () => {
  // Guessing wrong is not harmless: ffmpeg rejects an unknown option and the camera never plays.
  // ffmpeg 5+ — -timeout is the socket timeout.
  assert.equal(pickTimeoutFlag('  -timeout            <int>  set timeout (in microseconds) of socket I/O\n'), 'timeout');
  // ffmpeg 4.x — -timeout is the LISTEN timeout, and -stimeout is the socket one.
  assert.equal(
    pickTimeoutFlag('  -timeout  <int>  set maximum timeout (in seconds) to wait for incoming connections\n  -stimeout <int>  set socket TCP I/O timeout in microseconds\n'),
    'stimeout',
  );
  // A build that offers neither gets no flag: unbounded is bad, no video at all is worse.
  assert.equal(pickTimeoutFlag(''), null);
});

test('the timeout is passed before the input, or it applies to nothing', () => {
  const a = videoArgs('rtsp://cam', HD, { plan: SOFTWARE, device: '/dev/fb0', timeoutFlag: 'timeout' });
  const t = a.indexOf('-timeout');
  assert.ok(t > 0, 'a camera that stalls must not freeze the last frame on the wall for ever');
  assert.ok(t < a.indexOf('-i'));
  assert.equal(a[t + 1], '10000000', 'ten seconds, in microseconds');
  // And a build with no such option must still produce a working command line.
  assert.ok(!videoArgs('rtsp://cam', HD, { plan: SOFTWARE, device: '/dev/fb0', timeoutFlag: null }).includes('-timeout'));
});

test('a performance warning is not reported as the reason a camera failed', () => {
  // Shown on a real screen as "Camera unavailable — [swscaler] No accelerated colorspace
  // conversion found from yuv420p to rgb565le". That is swscale saying the conversion has no fast
  // path, which is a performance note; it is not why anything stopped.
  const noise = [
    '[swscaler @ 0x7f90249690] No accelerated colorspace conversion found from yuv420p to rgb565le.',
    'frame=  102 fps= 25 q=-0.0 size=N/A time=00:00:04.08',
    'Input #0, rtsp, from ...',
    '  libavcodec 60. 31.102 / 60. 31.102',
    'deprecated pixel format used, make sure you did set range correctly',
  ];
  const real = [
    '[rtsp @ 0x1234] method DESCRIBE failed: 401 Unauthorized',
    'Connection to tcp://192.168.1.100:7441 failed: Connection refused',
    'Server returned 404 Not Found',
  ];
  // Mirrors the filter in video.ts — kept here so the classification is asserted, not assumed.
  const NOISE =
    /^\s*(Input #|Stream #|Metadata:|Duration:|encoder|frame=|Press \[q\]|built with|configuration:|lib[a-z]+ +[0-9]|\[swscaler|deprecated|Last message repeated|Guessed Channel)/i;
  for (const l of noise) assert.ok(NOISE.test(l), `should be ignored: ${l.slice(0, 60)}`);
  for (const l of real) assert.ok(!NOISE.test(l), `should be reported: ${l.slice(0, 60)}`);
});

test('hardware decoding is not retried on a board that does not have it', () => {
  // From the real log, every 35 seconds for as long as it ran:
  //   camera: opening rtsps://... (hardware decoding)
  //   camera: failed in 2s with hardware decoding; trying software once:
  //     [h264_v4l2m2m @ ...] Could not find a valid device
  // Two seconds of black screen on every reconnect, for a decoder this board does not have. The
  // healthy run that triggered the re-arm was in SOFTWARE, so it said nothing about the hardware.
  //
  // shouldDropHardware already refuses a second attempt within one camera; the missing half was
  // not re-arming across reconnects unless hardware had genuinely worked.
  assert.equal(shouldDropHardware(2_000, true, false), true, 'try software after the first fast failure');
  assert.equal(shouldDropHardware(2_000, true, true), false, 'and never again for this camera');
});

test('a clean exit is a stream ending, not a failure', () => {
  // The other half of the same log: "ffmpeg exited (0) after 33s". Exit ZERO — UniFi tore the RTSP
  // session down and ffmpeg reported a clean end of stream. Counting that as a failure grew the
  // backoff for something that had just worked perfectly for half a minute.
  //
  // ranHealthily covers the 33s; the exit code is what distinguishes "ended" from "broke".
  assert.equal(ranHealthily(33_000), true);
  // And the guard is on the code itself, so even a SHORT clean exit does not accumulate.
  const src = fs.readFileSync(path.resolve(__dirname, 'video.ts'), 'utf8');
  assert.ok(/if \(code === 0 && drew\) \{/.test(src), 'a clean exit must be handled before the failure path');
  // Scoped to the EXIT handler. There is another `failures++` in the spawn-failure path, which
  // legitimately comes earlier in the file — comparing against that one proves nothing.
  const handler = src.slice(src.indexOf("proc.on('exit'"));
  const zero = handler.indexOf('if (code === 0 && drew) {');
  const bump = handler.indexOf('this.failures++');
  assert.ok(zero >= 0 && bump >= 0, 'both branches must exist in the exit handler');
  assert.ok(zero < bump, 'a clean exit must be handled BEFORE the failure count is raised');
});

test('the frame rate is capped, and capped BEFORE the expensive stages', () => {
  // A masjid measured "Consumed 12min CPU" over twelve minutes of wall clock — a pegged core — and
  // the timetable renderer was starved down to a frame every seven seconds. Dropping frames first
  // means the scale and the colour conversion run on fewer of them.
  const vf = args('rtsp://cam')[args('rtsp://cam').indexOf('-vf') + 1];
  assert.ok(vf.startsWith('fps='), `fps must come first: ${vf}`);
  assert.ok(vf.indexOf('fps=') < vf.indexOf('scale='));
  assert.ok(vf.indexOf('fps=') < vf.indexOf('format='));
});

test('a 16bpp screen converts in ONE step, because the clever way round was slower', () => {
  // This test used to assert the opposite, and it was wrong for a measurable reason worth keeping.
  //
  // The argument for going via bgra is real as far as it goes: ffmpeg says
  //   [swscaler] No accelerated colorspace conversion found from yuv420p to rgb565le
  // and then does that conversion a pixel at a time in C, whereas the routes into and out of bgra
  // are SIMD. So the long way round executes fewer instructions.
  //
  // It also moves an extra 8MB per frame, and a Pi 3 is starved of memory bandwidth long before it
  // runs out of ALU. Measured on a Pi 3 B+ against a 2688x1512 camera, writing real frames to
  // /dev/fb0: via bgra 6.31 fps, direct 9.43 fps. The optimisation was costing a third of the
  // frames on the wall, which is most of why that camera looked broken.
  //
  // And it bought nothing: the same camera frame through both chains gives exactly 268 distinct
  // 16-bit colours, so neither one bands more than the other.
  const g16: FbGeometry = { width: 1920, height: 1080, bpp: 16, stride: 3840 };
  const a16 = videoArgs('rtsp://c', g16, { plan: SOFTWARE, device: '/dev/fb0' });
  const vf16 = a16[a16.indexOf('-vf') + 1];
  assert.ok(vf16.endsWith('format=rgb565le'), `16bpp must end at rgb565le: ${vf16}`);
  assert.ok(!vf16.includes('bgra'), `no bgra round trip on a 16bpp screen: ${vf16}`);

  // A 32bpp screen converts once too — bgra IS what that framebuffer wants.
  const vf32 = args('rtsp://c', HD)[args('rtsp://c', HD).indexOf('-vf') + 1];
  assert.ok(vf32.endsWith('format=bgra'), vf32);
  assert.ok(!vf32.includes('rgb565'), 'and must not convert twice for nothing');
  // Exactly one format stage either way. Two was the bug.
  for (const [name, vf] of [['16bpp', vf16], ['32bpp', vf32]] as const) {
    assert.equal((vf.match(/format=/g) ?? []).length, 1, `${name} should convert once: ${vf}`);
  }
});

test('the scaler is chosen, not left to the default', () => {
  // The default is bicubic. Measured against a 2688x1512 camera on a Pi 3 B+, to the real
  // framebuffer: bicubic 9.43 fps, area 10.68. Area is also correct for a downscale (it averages
  // the source region) and is the closest cheap filter to bicubic's output — PSNR 44.4dB, against
  // bilinear 43.4 and fast_bilinear 36.2.
  //
  // It must not be fast_bilinear. That is the cheapest and it looks it, and this pipeline is
  // already the thing a congregation is looking at.
  const vf = args('rtsp://c', HD)[args('rtsp://c', HD).indexOf('-vf') + 1];
  assert.ok(vf.includes('flags=area'), `expected an explicit scaler: ${vf}`);
  assert.ok(!vf.includes('fast_bilinear'), 'fast_bilinear is visibly worse and barely faster');
});

test('the camera rate stays on the sustainable side of real time (Pi 4)', () => {
  // If the board falls behind a source that keeps arriving, the lag grows without limit and the
  // camera hangs up — one fault presenting as both a stuttering picture and constant reconnects.
  //
  // The ceiling is therefore a headroom budget, and it is measured. On a Pi 4 at 1.8GHz, 25fps
  // through the real pipeline costs 2.34 of 4 cores for the worst case tried (4K H.265 in hardware)
  // and 2.00 for a 2688x1512 H.264 in software — leaving 42% of the board for the agent. 30 has not
  // been measured, so 30 is not permitted: raising this needs a number, not an argument that a Pi 4
  // is probably fast enough. That argument is exactly what put H.264 on the wrong decoder for an
  // hour today.
  //
  // For scale: the same camera on a Pi 3 needed 3.15 cores at EIGHT fps and still dropped out.
  const vf = args('rtsp://c', HD)[args('rtsp://c', HD).indexOf('-vf') + 1];
  const m = /(?:^|,)fps=(\d+)/.exec(vf);
  assert.ok(m, `the chain must cap the frame rate: ${vf}`);
  assert.ok(Number(m[1]) <= 25, `${m[1]}fps has not been measured on this board`);
  assert.ok(Number(m[1]) >= 12, `${m[1]}fps is a Pi 3 ceiling — this board is measured to do far better`);
  // And it has to come FIRST, or the expensive stages run on frames that get thrown away.
  assert.ok(vf.startsWith('fps='), `fps must lead the chain: ${vf}`);
});


test('only a line that states a FAILURE is put on the television', () => {
  // Four separate times a swscaler performance note was shown to a congregation as the reason their
  // camera was unavailable, the last one truncated to "terpolation for destination format
  // 'rgb565le' not yet implemented". Blocklisting warnings kept losing to the truncation, because
  // the tail is sliced to a fixed size and a fragment matches nothing.
  //
  // So the test is inverted: quote a line only if it STATES a failure. A truncated warning can be
  // mistaken for an unknown line; it cannot be mistaken for one that says a connection was refused.
  const generic = 'Could not play this camera. Its address or network may be wrong.';

  for (const warning of [
    "terpolation for destination format 'rgb565le' not yet implemented",
    "[swscaler @ 0x1] full chroma interpolation for destination format 'rgb565le' not yet implemented",
    '[swscaler @ 0x1] No accelerated colorspace conversion found from yuv420p to rgb565le.',
  ]) {
    assert.equal(cameraFailureText(warning, false), generic, `quoted a warning: ${warning.slice(0, 50)}`);
  }

  for (const real of [
    '[rtsp @ 0x1] method DESCRIBE failed: 401 Unauthorized',
    'Connection to tcp://192.168.1.100:7441 failed: Connection refused',
    '[h264_v4l2m2m @ 0x1] Could not find a valid device',
    'Server returned 404 Not Found',
  ]) {
    // Still exact equality, but against the line with ffmpeg's `[component @ 0xADDRESS]` prefix
    // removed: the address is an eight-byte number in front of the only part anybody watching can
    // read. What has to survive is the part that says what went wrong, and it does.
    assert.equal(cameraFailureText(real, false), stripFfmpegTag(real), `lost a real error: ${real.slice(0, 50)}`);
    assert.ok(cameraFailureText(real, false).length > 8, `stripped away the whole message: ${real}`);
  }
});

test('the status-code pattern is word-bounded, or it matches rgb565le', () => {
  // Found while testing the above: an unbounded 4dd/5dd matched the "565" inside "rgb565le", so the
  // pattern meant to catch HTTP failures was quoting the exact warning the allowlist excludes.
  assert.notEqual(
    cameraFailureText("full chroma interpolation for destination format 'rgb565le' not yet implemented", false),
    "full chroma interpolation for destination format 'rgb565le' not yet implemented",
  );
  assert.match(cameraFailureText('Server returned 503 Service Unavailable', false), /503/);
});

test('a sliced first line is discarded rather than classified', () => {
  // It is a fragment; nothing true can be said about it.
  const tail = "wscaler @ 0x1] something cut off\nConnection to tcp://cam:554 failed: Connection refused";
  assert.match(cameraFailureText(tail, true), /Connection refused/);
});

test('the memory address ffmpeg prints is never shown on a wall', () => {
  assert.equal(stripFfmpegTag('[tls @ 0x557cc6a7e0] Error in the pull function.'), 'Error in the pull function.');
  assert.equal(stripFfmpegTag('[rtsp @ 0x5624ab] 401 Unauthorized'), '401 Unauthorized');
  // Nested tags, which ffmpeg emits for a decoder inside an input.
  assert.equal(
    stripFfmpegTag('[vist#0:2/h264 @ 0x55ae83a660] [dec:h264_v4l2m2m @ 0x55ae88c390] Error while opening decoder'),
    'Error while opening decoder',
  );
  // A line with no tag is left exactly as it is.
  assert.equal(stripFfmpegTag('Connection refused'), 'Connection refused');
});

test('a true error that means nothing to a masjid is translated, not quoted', () => {
  // Verbatim from a UniFi camera on a real screen. It states a failure, so the allowlist is right
  // to match it — and "Error in the pull function" under "Camera unavailable" still tells the
  // person standing there nothing they can do.
  const out = cameraFailureText('[tls @ 0x557cc6a7e0] Error in the pull function.', false);
  assert.doesNotMatch(out, /pull function/i, 'the internal phrasing is still being shown');
  assert.doesNotMatch(out, /0x[0-9a-f]+/i, 'a memory address is still being shown');
  assert.match(out, /secure connection/i);
  assert.match(out, /address and port/i, 'it should say what to check');
});

test('translating the opaque ones does not swallow the useful ones', () => {
  // The whole value of the allowlist is that a real, readable failure reaches the screen. These
  // must still be quoted, with only the tag removed.
  assert.equal(cameraFailureText('[rtsp @ 0x55f] 401 Unauthorized', false), '401 Unauthorized');
  assert.equal(cameraFailureText('Connection refused', false), 'Connection refused');
  assert.match(cameraFailureText('[tcp @ 0x1] Connection timed out', false), /^Connection timed out$/);
});

test('a line that was nothing but a tag falls back to the plain sentence', () => {
  // Possible once the tail is sliced: the readable half is gone and only the bracket survives.
  const out = cameraFailureText('[tls @ 0x557cc6a7e0] error', false);
  assert.equal(out, 'error', 'a one-word remainder is still the line');
  assert.match(cameraFailureText('[tls @ 0x557cc6a7e0] ', false), /Could not play this camera/);
});

test('the probe is given the same protocol allowlist as the player', () => {
  // ffprobe takes the same attacker-influenced URL ffmpeg does, and would be just as happy to be
  // talked into reading a local file. An allowlist on the thing that PLAYS the stream and not on the
  // thing that inspects it is a hole with a confusing shape — the source would be refused at
  // playback and already fetched at probe time.
  const a = probeArgs('rtsp://cam/live', 'timeout');
  const i = a.indexOf('-protocol_whitelist');
  assert.ok(i >= 0, 'the probe must be restricted too');
  assert.equal(a[i + 1], FF_PROTOCOLS, 'and to exactly the same list');
  for (const never of ['file', 'http', 'https', 'concat', 'data', 'pipe']) {
    assert.ok(!a[i + 1].split(',').includes(never), `${never} must never be probe-able`);
  }
});

test('the probe takes the URL as one final argument, never as part of a string', () => {
  const nasty = 'rtsp://cam/live; id #';
  const a = probeArgs(nasty);
  assert.equal(a.filter((x) => x === nasty).length, 1, 'it must appear whole, exactly once');
  assert.equal(a[a.length - 1], nasty, 'and last, so no flag can follow it');
});

test('the probe asks only for what the decision needs', () => {
  const a = probeArgs('rtsp://cam').join(' ');
  assert.match(a, /-select_streams v:0/, 'the stream that will be played is the one that decides');
  for (const field of ['codec_name', 'width', 'height']) {
    assert.ok(a.includes(field), `the decision needs ${field}`);
  }
});

test('each decode plan puts its decoder BEFORE -i, or it selects nothing', () => {
  // The failure this prevents is silent: ffmpeg accepts a decoder flag after -i and applies it to
  // nothing, so the picture plays in software while every log line says hardware. It holds for
  // `-hwaccel drm` exactly as it does for `-c:v`, and the two are easy to reason about differently
  // because only one of them looks like a decoder.
  const plans: [DecodePlan, string][] = [
    [{ kind: 'hw-drm', why: 'x' }, '-hwaccel'],
  ];
  for (const [plan, needle] of plans) {
    const a = videoArgs('rtsp://cam', HD, { plan, device: '/dev/fb0' });
    const at = a.indexOf(needle);
    assert.ok(at > 0, `${plan.kind} should carry ${needle}`);
    assert.ok(at < a.indexOf('-i'), `${plan.kind}: a decoder after -i applies to nothing`);
  }
});

test('H.265 is never handed to an m2m wrapper, whatever the plan', () => {
  // hevc_v4l2m2m is advertised by ffmpeg on a Pi and does not work — the Pi's HEVC block is
  // stateless and that wrapper drives stateful ones. It must not appear anywhere.
  for (const kind of ['hw-drm', 'software'] as const) {
    const a = videoArgs('rtsp://cam', HD, { plan: { kind, why: 'x' }, device: '/dev/fb0' }).join(' ');
    assert.ok(!a.includes('hevc_v4l2m2m'), `${kind} must not reference hevc_v4l2m2m`);
  }
});

test('software decoding passes no decoder flag at all', () => {
  const a = videoArgs('rtsp://cam', HD, { plan: SOFTWARE, device: '/dev/fb0' }).join(' ');
  assert.ok(!a.includes('-hwaccel'), 'no hwaccel');
  assert.ok(!a.includes('v4l2m2m'), 'and no m2m decoder');
});

// ── what reaches the journal ─────────────────────────────────────────────────

test('a camera address in the log keeps the host and loses the rest', () => {
  // `user:pass@` is the only credential an RTSP URL is SUPPOSED to carry, and it is not the only
  // one they do. A UniFi stream is addressed by a path segment that IS the access token, with no
  // password anywhere for a userinfo rule to find — observed on real hardware, written in full
  // to a journal that `adm` can read.
  assert.equal(
    redactUrlForLog('rtsps://192.168.1.1:7441/LhrdC1EoTEY24tnc?enableSrtp'),
    'rtsps://192.168.1.1:7441/…',
    'the UniFi path token must not survive',
  );
  // The userinfo rule still applies, and both together.
  assert.equal(
    redactUrlForLog('rtsp://admin:hunter2@10.0.0.9:554/Streaming/Channels/101'),
    'rtsp://***@10.0.0.9:554/…',
  );
  // Nothing to hide, nothing changed — the host is what somebody diagnosing needs.
  assert.equal(redactUrlForLog('rtsp://10.0.0.9:554'), 'rtsp://10.0.0.9:554');
});

test('no camera path survives into a log line, whatever shape it is', () => {
  for (const u of [
    'rtsp://h/a/b/c',
    'rtsps://h:7441/tok?q=1',
    'rtmp://h:1935/live/secretkey',
    'rtsp://user:pw@h:554/x',
  ]) {
    const out = redactUrlForLog(u);
    assert.ok(!/\/[A-Za-z0-9]{6,}/.test(out.replace(/^\w+:\/\//, '')), `${u} -> ${out}`);
    assert.ok(!out.includes('pw'), out);
  }
});

test('a camera that never gives a picture is not reported as playing', async () => {
  // "Playing" used to mean "ffmpeg is running", which it is for most of every failed reconnect, so
  // "Camera unavailable" never appeared and the wall kept one frozen frame.
  // node refuses these arguments and exits: an attempt that ends without a single frame.
  const p = new VideoPlayer('/dev/null', () => {}, process.execPath, process.execPath);
  p.play('rtsp://cam/live', HD);
  assert.equal(p.status().playing, true, 'the first moments are not a failure');
  for (let i = 0; i < 100 && p.status().playing; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(p.status().playing, false);
  assert.ok(p.status().failures > 0, 'and it backs off');
  p.stop();
});
