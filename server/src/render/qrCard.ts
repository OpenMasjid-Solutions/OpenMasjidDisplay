// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * One donation appeal as a slideshow picture: what it is, a QR code, and the address the code opens.
 *
 * 4:3, because a slide is contain-fitted into the box beside the timetable (`announcementView` in
 * svg.ts) and that box is close to it on a landscape and a portrait screen, so the code comes out as
 * large as it can. Black on white, whatever the timetable's theme: a phone has to read it from the
 * back of a hall. The domain is printed so people can see where the code goes before they scan it.
 */
import { Resvg } from '@resvg/resvg-js';
import qrcode from 'qrcode-generator';
import { fontOptions } from './fonts';
import { approxWidth } from './svg';

const W = 1440;
const H = 1080;
const INK = '#0b1f1a';
const KICKER: Record<string, string> = { zakat: 'Scan to give your zakat', tuition: 'Scan to pay tuition' };

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The largest size at which `text` fits `max`, down to `min`; past that it is cut with an ellipsis. */
function fit(text: string, size: number, min: number, max: number): { text: string; size: number } {
  while (size > min && approxWidth(text, size) > max) size -= 2;
  if (approxWidth(text, size) <= max) return { text, size };
  const chars = [...text];
  while (chars.length > 1 && approxWidth(`${chars.join('')}…`, size) > max) chars.pop();
  return { text: `${chars.join('').trimEnd()}…`, size };
}

/** One line, or two when that keeps the letters large. */
function titleLines(title: string): string[] {
  const words = title.split(' ');
  if (words.length < 2 || approxWidth(title, 84) <= W - 160) return [title];
  let best = [title, ''];
  let widest = Infinity;
  for (let i = 1; i < words.length; i++) {
    const pair = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
    const w = Math.max(...pair.map((l) => approxWidth(l, 84)));
    if (w < widest) [best, widest] = [pair, w];
  }
  return best;
}

export function renderQrCardSvg(slide: { title: string; type: string; url: string }): string {
  const text = (y: number, s: string, size: number, fill: string, weight = 700): string =>
    `<text x="${W / 2}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="middle" font-family="sans-serif">${esc(s)}</text>`;
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
    `<rect width="${W}" height="${H}" fill="#ffffff"/><rect width="${W}" height="130" fill="#0f5c49"/>`,
    text(88, KICKER[slide.type] ?? 'Scan to donate', 66, '#ffffff'),
  ];

  const lines = titleLines(slide.title).map((l) => fit(l, 84, 48, W - 160));
  const size = Math.min(...lines.map((l) => l.size));
  lines.forEach((l, i) => out.push(text(lines.length === 1 ? 262 : 222 + i * 92, l.text, size, INK)));

  const qr = qrcode(0, 'M');
  qr.addData(slide.url);
  qr.make();
  const n = qr.getModuleCount();
  // A whole number of pixels per module keeps every edge sharp. The white around it, four modules
  // each side, is part of the code: without it many phones do not see one at all.
  const top = lines.length === 1 ? 306 : 346;
  const cell = Math.floor((960 - top) / (n + 4));
  const x0 = Math.round((W - cell * n) / 2);
  const y0 = top + 2 * cell;
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${x0 + c * cell} ${y0 + r * cell}h${cell}v${cell}h${-cell}z`;
  out.push(`<path d="${d}" fill="#000000" shape-rendering="crispEdges"/>`);

  const host = fit(new URL(slide.url).host, 60, 34, W - 120);
  out.push(text(1032, host.text, host.size, INK), '</svg>');
  return out.join('');
}

export function renderQrCardPng(slide: { title: string; type: string; url: string }): Buffer {
  return Buffer.from(new Resvg(renderQrCardSvg(slide), { font: fontOptions() }).render().asPng());
}
