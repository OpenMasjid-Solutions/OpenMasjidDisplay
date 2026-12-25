// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * Is an ffmpeg process actually moving pictures, or only still running?
 *
 * A camera that goes silent without hanging up — a frozen recorder, a firewall that drops rather
 * than refuses — leaves ffmpeg waiting on it for ever, and "restart it when it exits" never comes.
 * The television holds the last picture, which looks like a working camera. Measured: 35 seconds
 * against a silent one and nothing on stderr either.
 *
 * `-progress pipe:1` is ffmpeg's own machine-readable count of frames written, in every version and
 * for every protocol, which a socket-timeout flag is not. Used by the server's camera conversion
 * and by the Pi's player.
 */
import type { ChildProcess } from 'node:child_process';

export const PROGRESS_ARGS = ['-progress', 'pipe:1'];

/** Longer than any normal wait for a camera's first full picture, short enough that somebody
 *  watching sees it come back. */
export const SILENT_LIMIT_MS = 20_000;

export class FrameWatch {
  /** frames written so far by this process */
  frames = 0;
  /** when the count last went up, or when the process started */
  since: number;
  private partial = '';

  constructor(now = Date.now()) {
    this.since = now;
  }

  /** Feed it stdout. Returns true when new frames were reported. */
  push(chunk: Buffer | string, now = Date.now()): boolean {
    const lines = (this.partial + String(chunk)).split('\n');
    this.partial = (lines.pop() ?? '').slice(-200);
    let moved = false;
    for (const line of lines) {
      const n = Number(/^frame=\s*(\d+)/.exec(line)?.[1] ?? 0);
      if (n > this.frames) {
        this.frames = n;
        this.since = now;
        moved = true;
      }
    }
    return moved;
  }
}

/**
 * Watch a process started with PROGRESS_ARGS and its stdout piped, and kill it once it has written
 * nothing for `limitMs`. Killing is enough: both callers already restart ffmpeg when it exits.
 */
export function killWhenSilent(
  proc: ChildProcess,
  opts: { onSilent: () => void; onFrames?: () => void; limitMs?: number; everyMs?: number },
): FrameWatch {
  const watch = new FrameWatch();
  proc.stdout?.on('data', (d: Buffer) => {
    if (watch.push(d)) opts.onFrames?.();
  });
  const timer = setInterval(() => {
    if (Date.now() - watch.since < (opts.limitMs ?? SILENT_LIMIT_MS)) return;
    clearInterval(timer);
    opts.onSilent();
    // SIGKILL: a process stuck in a read may never get round to a polite signal.
    proc.kill('SIGKILL');
  }, opts.everyMs ?? 5_000);
  timer.unref?.();
  proc.once('exit', () => clearInterval(timer));
  proc.once('error', () => clearInterval(timer));
  return watch;
}
