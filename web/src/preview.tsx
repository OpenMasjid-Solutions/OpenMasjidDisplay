// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** The large live picture on a card: a timetable as it is drawn now, or a camera's latest still. */
import { useEffect, useState, type ReactNode } from 'react';
import { withBase } from './base';
import type { AppState, ContentRef } from './types';
import { IconCamera, IconCast, IconClock, IconPower } from './ui';

/** Counts up every 20 seconds while somebody can see the page, to ask for new pictures. */
export function useRefresh(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) setTick((n) => n + 1); }, 20_000);
    return () => clearInterval(t);
  }, []);
  return tick;
}

/** What is behind the picture shows until it has come, and when it cannot. */
export function LivePicture({ content, state, tick, children }: { content: ContentRef; state: AppState; tick: number; children?: ReactNode }) {
  const [failed, setFailed] = useState(false);
  const [there, setThere] = useState(false);
  const timetable = content.kind === 'timetable' ? state.timetables.find((t) => t.id === content.id) : undefined;
  const source = content.kind === 'source' ? state.sources.find((s) => s.id === content.id) : undefined;
  const src = timetable ? withBase(`/api/preview/${timetable.id}?v=${tick}`)
    : source ? withBase(`/api/sources/${encodeURIComponent(source.id)}/snapshot?v=${tick}`) : '';
  useEffect(() => setFailed(false), [src]);
  useEffect(() => setThere(false), [content.id]);
  const Icon = content.kind === 'off' ? IconPower : timetable ? IconClock : source?.type === 'hdmi' ? IconCast : IconCamera;
  return (
    <div className={`c-live${timetable?.orientation === 'portrait' ? ' c-live--portrait' : ''}`}>
      <div className="c-live__behind" hidden={there && !!src}>
        <Icon size={40} />
        <span>
          {content.kind === 'off' ? 'Off'
            : timetable ? 'The picture will appear shortly…'
              : source ? <><bdi>{source.name}</bdi><small>{failed ? 'No picture from it just now' : source.type === 'hdmi' ? 'HDMI' : 'Camera'}</small></>
                : 'This was removed. Choose something else.'}
        </span>
      </div>
      {src && !failed && <img key={content.id} src={src} alt={`${timetable ? 'Preview of' : 'Latest picture from'} ${(timetable ?? source)!.name}`} onLoad={() => setThere(true)} onError={() => { setFailed(true); setThere(false); }} />}
      {children}
    </div>
  );
}
