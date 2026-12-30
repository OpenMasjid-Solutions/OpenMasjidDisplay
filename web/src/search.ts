// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** What the search in the top bar finds, and in which order. OpenMasjidOS's own
 *  (packages/ui/src/lib/search.ts), with only the parts this panel uses. Change it there first. */

export interface Findable {
  /** What it is called. One that matches here comes before one that only matches in `also`. */
  names: string[];
  /** What else somebody may type for it: its room, its kind. */
  also: (string | undefined)[];
}

export interface FindSection<T extends Findable> {
  title: string;
  items: T[];
}

/** Letters an Arabic and an Urdu keyboard write differently, or that people leave the dots off. */
const SAME: Record<string, string> = {
  '\u0671': '\u0627', // alef wasla: alef
  '\u0649': '\u064a', // alef maksura: yeh
  '\u06cc': '\u064a', // Urdu yeh: yeh
  '\u06a9': '\u0643', // Urdu kaf: kaf
  '\u06c1': '\u0647', // Urdu heh: heh
  '\u06be': '\u0647', // two-eyed heh: heh
  '\u06d5': '\u0647', // ae: heh
  '\u0629': '\u0647', // teh marbuta: heh
  '\u06c3': '\u0647', // Urdu teh marbuta: heh
};

/** The text without what two people may write differently: capitals, accents, vowel marks, apostrophes. */
export function fold(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\p{M}\p{Cf}\u0640'\u2018\u2019\u02bb-\u02bf]/gu, '')
    .replace(/[\u0629\u0649\u0671\u06a9\u06be\u06c1\u06c3\u06cc\u06d5]/g, (c) => SAME[c]!)
    .replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) & 15))
    .toLowerCase();
}

/** 0 is the best. Every word has to be somewhere, or it is Infinity. */
function rank(words: string[], { names, also }: Findable): number {
  const called = names.map(fold);
  const typed = words.join(' ');
  if (called.includes(typed)) return 0;
  if (called.some((name) => name.startsWith(typed))) return 1;
  if (called.some((name) => words.every((w) => ` ${name}`.includes(` ${w}`)))) return 2;
  if (called.some((name) => words.every((w) => name.includes(w)))) return 3;
  const all = [...called, ...also.map((text) => fold(text ?? ''))];
  return words.every((w) => all.some((text) => text.includes(w))) ? 4 : Infinity;
}

/** What matches, the best first: in each section, and the section it is in before the others. */
export function search<T extends Findable>(query: string, sections: FindSection<T>[]): FindSection<T>[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return sections
    .map(({ title, items }) => ({
      title,
      found: items.map((item) => ({ item, rank: rank(words, item) })).filter((f) => f.rank < Infinity).sort((a, b) => a.rank - b.rank),
    }))
    .filter((s) => s.found.length)
    .sort((a, b) => a.found[0]!.rank - b.found[0]!.rank)
    .map(({ title, found }) => ({ title, items: found.map((f) => f.item) }));
}

/** Does this key open the search? "/" is only a letter while somebody is typing. */
export function opensSearch(
  e: { key: string; code: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean },
  typing: boolean,
): boolean {
  if (e.altKey) return false;
  if (!e.ctrlKey && !e.metaKey) return e.key === '/' && !typing;
  // With an Arabic or Urdu keyboard on, the K key says another letter.
  return !e.shiftKey && (e.key.toLowerCase() === 'k' || (e.code === 'KeyK' && !/^[a-z]$/i.test(e.key)));
}
