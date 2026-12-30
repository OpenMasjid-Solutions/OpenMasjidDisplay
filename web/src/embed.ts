// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * This panel inside the OpenMasjidOS dashboard's own page: a frame under its top bar, on the masjid's
 * network only. The two windows are separate sites and talk only through the few messages below.
 * docs/USING_THE_FABRIC.md §14.
 *
 * Every rule here is about who is on the other side. A page that frames us is believed only when the
 * SERVER named the same dashboard, and each message is checked again as it comes. Nothing a message says
 * is ever loaded as an address: `navigate` only picks one of this panel's own pages.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { BASE } from './base';
import { plainAddress } from './jump';
import { opensSearch } from './search';

const KEY = 'omd-embed';

/** The frame's claim, out of the `#omos=` part of the address. Kept for this tab, because the address
 *  loses it and signing out reloads the page. Only a claim: `trustedParent` decides. */
export function keepClaim(p: { embed?: unknown; parentOrigin?: unknown }): void {
  if (p.embed !== 1 || typeof p.parentOrigin !== 'string') return;
  try { sessionStorage.setItem(KEY, p.parentOrigin); } catch { /* storage refused: this load is not framed */ }
}

/** The dashboard's origin when `claimed` is exactly that, or ''. `omosBase` is what our own server says. */
export function trustedParent(claimed: string | null, omosBase: string, here: { protocol: string; hostname: string }, base = BASE): string {
  // Not from outside the masjid, and not without OpenMasjidOS.
  if (!claimed || base || !/^https?:\/\//i.test(omosBase)) return '';
  try {
    const os = new URL(omosBase);
    // The dashboard may be opened by another of the box's names, and then this panel is on that same name.
    const known = [`https://${os.hostname}`, `https://${here.hostname}`];
    if (os.protocol === 'https:') known.push(os.origin);
    return here.protocol === 'https:' && known.includes(claimed) ? claimed : '';
  } catch {
    return '';
  }
}

export interface Appearance { theme?: string; accent?: string; style?: string; lang?: string }
export type FromDashboard = { type: 'navigate'; path: string } | ({ type: 'appearance' } & Appearance);

/** One of our own pages, as a path, or '' for anything that could name another site. */
export function ownPath(path: unknown): string {
  if (typeof path !== 'string' || path.length > 2000 || !path.startsWith('/')) return '';
  try {
    const url = new URL(path, location.origin);
    return url.origin === location.origin && !/^\/\/|\\/.test(path) ? url.pathname + url.search : '';
  } catch {
    return '';
  }
}

/** A message, if it is the dashboard's and one we know. */
export function readMessage(e: { origin: string; source: unknown; data: unknown }, osOrigin: string, parent: unknown): FromDashboard | null {
  if (!osOrigin || e.origin !== osOrigin || e.source !== parent) return null;
  const m = e.data as { ns?: unknown; v?: unknown; type?: unknown; path?: unknown } & Record<string, unknown> | null;
  if (!m || typeof m !== 'object' || m.ns !== 'omos-embed' || m.v !== 1) return null;
  if (m.type === 'navigate') {
    const path = ownPath(m.path);
    return path ? { type: 'navigate', path } : null;
  }
  if (m.type !== 'appearance') return null;
  const word = (v: unknown) => (typeof v === 'string' && v.length <= 40 ? v : undefined);
  return { type: 'appearance', theme: word(m.theme), accent: word(m.accent), style: word(m.style), lang: word(m.lang) };
}

/* ── What the rest of the panel uses. Not framed, `visit` is an ordinary link and the others do nothing. ── */

let frame: { report: (address: string) => void; visit: (address: string) => void } | null = null;
const unsaved = new Set<object>();

/** Something typed and not saved, until the returned function is called. */
export function holdUnsaved(): () => void {
  const it = {};
  unsaved.add(it);
  return () => void unsaved.delete(it);
}

/** The panel moved to this address by itself. */
export const report = (address: string): void => frame?.report(address);

/** Go to another of this panel's pages: `?edit=<id>` and so on. */
export const visit = (search: string): void => {
  if (frame) frame.visit(`/${search}`);
  else window.open(window.location.pathname + search, '_self');
};

export interface Frame {
  /** in the dashboard's page: its top bar is there, so ours is not */
  framed: boolean;
  /** counts the pages the dashboard, or the panel, has gone to by address */
  visits: number;
  /** set while something would be lost: draw the question, and call one of the two */
  asking: { leave: () => void; stay: () => void } | null;
}

/** Joins the dashboard's page when there is one. `ready` once our server has said who the dashboard is. */
export function useFrame(omosBase: string, onAppearance: (a: Appearance) => void): Frame {
  const [visits, setVisits] = useState(0);
  const [pending, setPending] = useState<(() => void) | null>(null);
  const look = useRef(onAppearance);
  look.current = onAppearance;
  let claimed: string | null = null;
  try { claimed = window.self !== window.top ? sessionStorage.getItem(KEY) : null; } catch { /* storage refused */ }
  const osOrigin = trustedParent(claimed, omosBase, window.location);

  /** Straight away, or after asking when something typed would be lost. */
  const leaving = useCallback((go: () => void) => {
    if (unsaved.size) setPending(() => go);
    else go();
  }, []);

  useEffect(() => {
    if (!osOrigin) return;
    const parent = window.parent;
    const post = (type: string, path?: string) => parent.postMessage({ ns: 'omos-embed', v: 1, type, ...(path !== undefined && { path }) }, osOrigin);
    const here = () => location.pathname + location.search;
    // The dashboard keeps the history. A second one in here would make Back stop twice.
    const show = (path: string) => history.replaceState(null, '', path);
    let said = plainAddress(here());

    const goTo = (path: string) => {
      show(path);
      setVisits((n) => n + 1);
    };
    frame = {
      report: (address) => {
        if (address === said) return;
        said = address;
        show(address);
        post('route', address);
      },
      visit: (address) => leaving(() => {
        said = plainAddress(address);
        goTo(address);
        post('route', said);
      }),
    };
    const onMessage = (e: MessageEvent) => {
      const m = readMessage(e, osOrigin, parent);
      if (m?.type === 'appearance') look.current(m);
      if (m?.type === 'navigate' && m.path !== here()) {
        leaving(() => {
          said = plainAddress(m.path);
          goTo(m.path);
        });
      }
    };
    const onClick = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!a || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || (a.target && a.target !== '_self')) return;
      if (a.origin !== osOrigin && a.origin !== new URL(omosBase).origin) return;
      e.preventDefault();
      leaving(() => post('open-os', a.pathname + a.search + a.hash));
    };
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof Element && !!e.target.closest('textarea, select, [contenteditable], input:not([type=checkbox], [type=radio])');
      if (e.defaultPrevented || !opensSearch(e, typing) || document.querySelector('[role=dialog]')) return;
      e.preventDefault();
      post('search');
    };
    window.addEventListener('message', onMessage);
    document.addEventListener('click', onClick);
    window.addEventListener('keydown', onKey);
    post('ready', here());
    return () => {
      frame = null;
      window.removeEventListener('message', onMessage);
      document.removeEventListener('click', onClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [osOrigin, omosBase, leaving]);

  return {
    framed: !!osOrigin,
    visits,
    asking: pending && {
      leave: () => { setPending(null); pending(); },
      // The dashboard may already say the other address: tell it where we still are.
      stay: () => {
        setPending(null);
        window.parent.postMessage({ ns: 'omos-embed', v: 1, type: 'route', path: location.pathname + location.search }, osOrigin);
      },
    },
  };
}
