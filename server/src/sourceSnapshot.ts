// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * One still picture of a camera or HDMI device that a screen is showing, for the control panel's cards.
 *
 * Read from our own MediaMTX path and never from the camera's address: the path is there only while a
 * screen is set to the source, and a camera that is already being watched is not opened a second time.
 */
import { spawn } from 'node:child_process';
import { config } from './config';

const KEEP_MS = 15_000;
/** A camera that did not answer is not asked again at every refresh of the page. */
const KEEP_FAILED_MS = 60_000;
const TIMEOUT_MS = 12_000;
const MAX_BYTES = 2_000_000;

/** Array-form, and only what a local RTSP read needs: never file:, http: or concat:. */
export const snapshotArgs = (sourceId: string): string[] => [
  '-hide_banner', '-loglevel', 'error', '-nostdin',
  '-protocol_whitelist', 'rtsp,rtp,tcp',
  '-rtsp_transport', 'tcp',
  '-i', `${config.rtspInternal}/${sourceId}`,
  '-map', '0:v:0', '-frames:v', '1', '-vf', 'scale=960:-2', '-c:v', 'mjpeg', '-q:v', '5', '-f', 'image2pipe', 'pipe:1',
];

function grab(sourceId: string): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const proc = spawn(process.env.FFMPEG_PATH || 'ffmpeg', snapshotArgs(sourceId), { stdio: ['ignore', 'pipe', 'ignore'] });
    const parts: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => proc.kill('SIGKILL'), TIMEOUT_MS);
    proc.stdout.on('data', (d: Buffer) => {
      size += d.length;
      if (size > MAX_BYTES) proc.kill('SIGKILL');
      else parts.push(d);
    });
    const done = (ok: boolean) => {
      clearTimeout(timer);
      resolve(ok && size > 0 && size <= MAX_BYTES ? Buffer.concat(parts) : null);
    };
    proc.on('error', () => done(false));
    proc.on('close', (code) => done(code === 0));
  });
}

const kept = new Map<string, { until: number; picture: Promise<Buffer | null> }>();
let last: Promise<unknown> = Promise.resolve();

/** A JPEG, or null when there is no picture. One ffmpeg at a time: this machine also draws the screens. */
export function sourceSnapshot(sourceId: string, take = grab, now = Date.now): Promise<Buffer | null> {
  const have = kept.get(sourceId);
  if (have && now() < have.until) return have.picture;
  for (const [id, k] of kept) if (now() >= k.until) kept.delete(id);
  const picture = last.then(() => take(sourceId)).catch(() => null);
  last = picture;
  const entry = { until: Infinity, picture };
  kept.set(sourceId, entry);
  void picture.then((p) => { entry.until = now() + (p ? KEEP_MS : KEEP_FAILED_MS); });
  return picture;
}
