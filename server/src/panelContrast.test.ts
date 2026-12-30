// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * The control panel's ink, measured against what it actually sits on: WCAG AA, in both themes and
 * under each of the five accents the dashboard can hand over, and in the colorful style's own blue. A pairing that passes in cyan says
 * nothing about gold, and no line of CSS looks wrong when it fails, so this does the arithmetic.
 *
 * It reads the panel's real stylesheets off disk, the way changelog.test.ts reads the real
 * CHANGELOG, and the contrast function is the renderer's own, so the panel and the screens cannot
 * come to different views of what AA is.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { contrastRatio } from './render/svg';

const styles = path.resolve(__dirname, '..', '..', 'web', 'src', 'styles');
const read = (f: string) => fs.readFileSync(path.join(styles, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const TOKENS = read('tokens.css');
const SHEETS = { 'app.css': read('app.css'), 'shell.css': read('shell.css') };

/** AA for body text. The panel is read at a desk, so the large-text allowance is not claimed. */
const AA = 4.5;
const THEMES = ['dark', 'light'] as const;
const ACCENTS = ['', 'cyan', 'teal', 'sky', 'violet', 'gold'];
const STYLES = ['plain', 'colorful'] as const;

/** What each variable comes to on <html data-theme data-accent data-style>, as the browser's cascade has it. */
function look(theme: string, accent: string, style: string = 'plain'): (name: string) => string {
  const rules = [...TOKENS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap((m, order) =>
    m[1].split(',').map((sel) => sel.trim()).flatMap((sel) => {
      const parts = sel.match(/:root|\[data-theme\]|\[data-(?:theme|accent|style)="\w+"\]/g) ?? [];
      const applies = parts.join('') === sel && parts.length > 0 &&
        parts.every((p) => p === ':root' || p === '[data-theme]' || p === `[data-style="${style}"]` || p === `[data-theme="${theme}"]` || p === `[data-accent="${accent}"]`);
      return applies ? [{ order, weight: parts.length, body: m[2] }] : [];
    }));
  rules.sort((a, b) => a.weight - b.weight || a.order - b.order);
  const vars = new Map(rules.flatMap((r) => [...r.body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((d) => [d[1], d[2].trim()] as const)));
  const value = (raw: string): string => {
    const flat = raw.replace(/var\((--[\w-]+)\)/g, (_, n: string) => value(vars.get(n) ?? assert.fail(`no ${n}`)));
    const mix = /^color-mix\(in srgb, (#[0-9a-f]{6}) (\d+)%, (#[0-9a-f]{6})\)$/i.exec(flat);
    if (!mix) return flat;
    const at = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
    return `#${[0, 1, 2].map((i) => Math.round((at(mix[1], i) * Number(mix[2]) + at(mix[3], i) * (100 - Number(mix[2]))) / 100).toString(16).padStart(2, '0')).join('')}`;
  };
  return (name) => {
    const out = value(`var(${name})`);
    assert.match(out, /^#[0-9a-f]{6}$/i, `${name} should come to a plain colour`);
    return out;
  };
}

function below(floor: number, pairs: [string, string[]][]): string[] {
  const bad: string[] = [];
  for (const style of STYLES) for (const theme of THEMES) for (const accent of ACCENTS) {
    const colour = look(theme, accent, style);
    for (const [ink, backs] of pairs) for (const back of backs) {
      const r = contrastRatio(colour(ink), colour(back));
      if (!(r >= floor)) bad.push(`${style}/${theme}/${accent || 'none'}: ${ink} on ${back} is ${r.toFixed(2)}:1`);
    }
  }
  return [...new Set(bad)];
}

test('the look is worked out as a browser would', () => {
  // A guard on the guard: a renamed token or attribute would otherwise measure the wrong thing.
  assert.equal(look('dark', '')('--bg'), '#131416');
  assert.equal(look('light', '')('--bg'), '#ffffff');
  assert.equal(look('dark', '')('--accent'), look('dark', 'cyan')('--accent'));
  for (const theme of THEMES) assert.equal(new Set(ACCENTS.slice(1).map((a) => look(theme, a)('--accent'))).size, 5, `${theme}: five accents`);
});

test('colorful is Display’s own blue whatever the accent, and its cards stand out from the page', () => {
  for (const accent of ACCENTS) {
    const at = (theme: string) => ['--accent', '--accent-fill', '--on-accent', '--bg', '--card-bg'].map(look(theme, accent, 'colorful'));
    assert.deepEqual(at('dark'), ['#5aa5f7', '#5aa5f7', '#041326', '#111316', '#1a1e24'], accent);
    assert.deepEqual(at('light'), ['#1f66c0', '#1f66c0', '#ffffff', '#f1f4f8', '#ffffff'], accent);
  }
});

test('a page’s heading can be read on the tint behind it', () => {
  const bad = THEMES.flatMap((theme) => ['--text-1', '--text-2', '--text-4'].filter((ink) => {
    const colour = look(theme, '', 'colorful');
    return contrastRatio(colour(ink), colour('--accent-tint')) < AA;
  }).map((ink) => `${theme} ${ink}`));
  assert.deepEqual(bad, []);
});

test('everything written on the page, a card, a bar or a row clears AA', () => {
  const surfaces = ['--bg', '--surface-1', '--surface-2', '--row-hover', '--row-selected'];
  assert.deepEqual(below(AA, [
    ['--text-1', surfaces],
    ['--text-2', surfaces],
    ['--text-3', surfaces],
    ['--text-4', ['--bg', '--surface-1']],
    ['--accent', ['--bg', '--surface-1', '--surface-2', '--accent-soft']],
    ['--ok', ['--bg', '--surface-1', '--row-hover', '--row-selected']],
    ['--warn', ['--bg', '--surface-1', '--row-hover', '--row-selected']],
    ['--bad', ['--bg', '--surface-1', '--row-hover', '--row-selected']],
  ]), []);
});

test('the ink on every filled element clears AA', () => {
  // Never a fixed white: on the dark theme's gold it is 1.67:1.
  assert.deepEqual(below(AA, [['--on-accent', ['--accent-fill']], ['--on-solid', ['--bad-solid', '--ok-solid', '--warn-solid']]]), []);
  assert.ok(contrastRatio('#ffffff', look('dark', 'gold')('--accent-fill')) < AA);
});

test('the edge of a control and a focus ring can be told from what is behind them', () => {
  assert.deepEqual(below(3, [['--control-line', ['--bg', '--surface-1']], ['--accent', ['--bg', '--surface-1', '--surface-2']]]), []);
});

test('no rule paints a fixed white on a themed fill, or the fill’s ink on anything else', () => {
  const bad: string[] = [];
  for (const [file, css] of Object.entries(SHEETS)) {
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const ink = /(?:^|[;\s])color:\s*([^;]+)/.exec(m[2])?.[1].trim() ?? '';
      const fill = /background(?:-color)?:\s*([^;]+)/.exec(m[2])?.[1].trim() ?? '';
      const where = `${file}: ${m[1].trim().slice(0, 50)} — ${ink} on ${fill}`;
      if (/^#fff/i.test(ink) && /var\(--/.test(fill)) bad.push(where);
      if (ink === 'var(--on-accent)' && fill !== 'var(--accent-fill)') bad.push(where);
      if (ink === 'var(--on-solid)' && !/^var\(--\w+-solid\)$/.test(fill)) bad.push(where);
    }
  }
  assert.deepEqual(bad, []);
});
