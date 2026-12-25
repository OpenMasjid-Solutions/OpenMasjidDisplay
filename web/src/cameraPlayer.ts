// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * Plays a camera or HDMI source on a browser screen, and keeps trying until it has a picture.
 *
 * Nobody is standing at a television to press reload, so every way of losing the picture ends in
 * the same place: throw the player away and build a new one a few seconds later. It replaced two
 * dead ends — after the first playlist failed, hls.js was asked to carry on loading a stream it
 * had never learnt about, and a browser that plays HLS by itself was never retried at all.
 */
import type HlsType from 'hls.js';

export interface PlayerOptions {
  src: string;
  /** put words on the wall instead of a black rectangle */
  show(title: string, detail: string): void;
  hide(): void;
  /** hls.js, fetched only when the browser cannot play HLS itself; replaced in tests */
  loadHls?: () => Promise<typeof HlsType>;
}

export const RETRY_MS = 3000;
/** A picture that has not moved for this long is a dead stream, whatever the player says. */
export const STALL_MS = 30_000;
/** MediaMTX opens a camera on demand, so failing for the first few seconds is normal. */
export const CONNECT_GRACE_MS = 20_000;

export class CameraPlayer {
  private id: string | null = null;
  private name = '';
  private startedAt = 0;
  private video: HTMLVideoElement | null = null;
  private hls: HlsType | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private watch: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly opts: PlayerOptions) {}

  /**
   * Show this source. Called on every one-second redraw, so the same source again does nothing.
   * Keyed on the SOURCE, not the URL: the URL is identical for every camera — the server resolves
   * it against whatever the screen is currently showing.
   */
  play(id: string, name: string): void {
    if (this.id === id) return;
    this.stop();
    this.id = id;
    this.name = name;
    this.startedAt = Date.now();
    void this.start();
  }

  stop(): void {
    this.id = null;
    clearTimeout(this.retry);
    this.teardown();
  }

  private teardown(): void {
    clearInterval(this.watch);
    this.hls?.destroy();
    this.hls = null;
    const el = this.video;
    this.video = null;
    if (!el) return;
    // Emptying the element is what makes a browser drop a stream it was playing natively.
    el.removeAttribute('src');
    el.load();
    el.remove();
  }

  private fail(el: HTMLVideoElement): void {
    if (this.video !== el) return; // a player already replaced or stopped
    this.teardown();
    if (Date.now() - this.startedAt < CONNECT_GRACE_MS) this.connecting();
    else this.opts.show('Camera unavailable', 'Still trying — it will appear when the stream returns.');
    this.retry = setTimeout(() => void this.start(), RETRY_MS);
  }

  private connecting(): void {
    this.opts.show('Connecting to the camera…', this.name);
  }

  private async start(): Promise<void> {
    const { src, show, hide } = this.opts;
    const el = document.createElement('video');
    el.autoplay = true;
    el.muted = true; // a browser will refuse to autoplay with sound, and a wall has no speakers
    el.playsInline = true;
    el.controls = false;
    el.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;object-fit:contain;background:#000;z-index:1;';
    document.body.appendChild(el);
    this.video = el;
    // A retry leaves "Camera unavailable" up until there really is a picture: a message that
    // flickers on every attempt is worse than none.
    if (Date.now() - this.startedAt < CONNECT_GRACE_MS) this.connecting();
    el.addEventListener('playing', () => {
      if (this.video === el) hide();
    });

    let at = 0;
    let movedAt = Date.now();
    this.watch = setInterval(() => {
      if (el.currentTime !== at || document.hidden) {
        at = el.currentTime;
        movedAt = Date.now();
      } else if (Date.now() - movedAt >= STALL_MS) this.fail(el);
    }, 5000);

    // Native HLS first (Safari, iOS, several smart-TV browsers) because it costs nothing; hls.js
    // only where the browser cannot — and it is a DYNAMIC import, so a masjid whose screens only
    // ever show a timetable never downloads it.
    if (el.canPlayType('application/vnd.apple.mpegurl')) {
      el.addEventListener('error', () => this.fail(el));
      el.src = src;
      return;
    }
    try {
      const Hls = await (this.opts.loadHls ?? (() => import('hls.js').then((m) => m.default)))();
      if (this.video !== el) return; // switched away while it was downloading
      if (!Hls.isSupported()) {
        clearInterval(this.watch);
        show('This screen’s browser cannot play video', 'Use a decoder box for camera screens.');
        return;
      }
      const h = new Hls({
        // Low latency is deliberately OFF. It asks for a "part" every fraction of a second,
        // which on a Raspberry Pi is a lot of CPU and a lot of requests to watch a camera that
        // nobody is frame-racing. A second or two behind is fine on a wall.
        lowLatencyMode: false,
        // Keep almost nothing behind the live edge: a wall screen is never scrubbed backwards,
        // and buffered video is memory a small box does not have to spare.
        backBufferLength: 10,
        // The first playlist request is EXPECTED to 404 for a few seconds. MediaMTX pulls a
        // camera on demand, so nothing exists until our request wakes it — being patient here
        // is the difference between "it works" and "Camera unavailable" every time a screen
        // switches to a camera.
        manifestLoadPolicy: {
          default: {
            maxTimeToFirstByteMs: 20_000,
            maxLoadTimeMs: 30_000,
            timeoutRetry: { maxNumRetry: 6, retryDelayMs: 1000, maxRetryDelayMs: 4000 },
            errorRetry: { maxNumRetry: 8, retryDelayMs: 1000, maxRetryDelayMs: 4000 },
          },
        },
      });
      this.hls = h;
      // Non-fatal errors are left to hls.js entirely, and it gets one go at a decoder error. A
      // fatal one is the end of this player, not of the camera.
      let recovered = false;
      h.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) {
          recovered = true;
          h.recoverMediaError();
        } else this.fail(el);
      });
      h.loadSource(src);
      h.attachMedia(el);
    } catch {
      this.fail(el); // the player itself did not download: the same network, so the same retry
    }
  }
}
