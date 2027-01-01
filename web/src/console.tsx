// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** What a list page is made of: filters, a table, and the panel a row opens. OpenMasjidOS's own
 *  (packages/ui/src/console), with only the parts this panel uses. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { report } from './embed';
import { addressOf, type Tab } from './jump';
import { IconFilter, IconX, Spinner, jumpTarget, useTopOverlay } from './ui';

/** A page's heading and one main button, its filters before it and its open panel after. */
export function Page({ title, sub, action, filters, panel, children }: {
  title: string; sub: string; action?: ReactNode; filters?: ReactNode; panel?: ReactNode; children: ReactNode;
}) {
  // On a phone they cover the list, so there they start closed.
  const [open, setOpen] = useState(() => !window.matchMedia?.('(max-width: 899.98px)').matches);
  const handle = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  // Of the two buttons a phone only ever shows one, so the keyboard moves to whichever that is.
  const toggle = () => {
    flushSync(() => setOpen(!open));
    (open ? opener : handle).current?.focus();
  };
  return (
    <div className="c-page">
      {filters && (
        <aside className="c-filters" data-open={open} aria-label="Filters">
          <div className="c-filters__body">{filters}</div>
          <button ref={handle} type="button" className="c-filters__handle" aria-expanded={open} aria-label={open ? 'Hide filters' : 'Show filters'} onClick={toggle}>
            {open ? <IconX size={14} /> : <IconFilter size={14} />}
          </button>
        </aside>
      )}
      <div className="c-page__content">
        <div className="c-page__head">
          <div>
            <h1 className="page-title">{title}</h1>
            <p className="page-sub">{sub}</p>
          </div>
          {filters && <button ref={opener} type="button" className="btn c-filters__open" aria-expanded={open} aria-label="Show filters" onClick={toggle}><IconFilter size={16} /></button>}
          {action}
        </div>
        {children}
      </div>
      {panel}
    </div>
  );
}

/** Tick boxes for one thing to filter by. None ticked means all of them. */
export function FilterChecks<T extends string>({ title, options, value, onChange }: {
  title: string; options: { id: T; label: string }[]; value: T[]; onChange: (v: T[]) => void;
}) {
  return (
    <section className="c-fsec" aria-label={title}>
      <h2>{title}</h2>
      {options.map((o) => (
        <label key={o.id} className="c-check">
          <input type="checkbox" checked={value.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...value, o.id] : value.filter((v) => v !== o.id))} />
          {o.label}
        </label>
      ))}
    </section>
  );
}

export interface Column<T> {
  head: string;
  cell: (row: T) => ReactNode;
  /** 'wide' is left out on a phone, 'spare' whenever the list is narrow, 'acts' holds buttons and switches. */
  kind?: 'wide' | 'spare' | 'acts';
}

/** The first column's words open the row's panel; so does the rest of the row, for a mouse. */
export function DataTable<T extends { id: string }>({ label, rows, columns, open, onOpen }: {
  label: string; rows: T[]; columns: Column<T>[]; open?: string; onOpen: (row: T) => void;
}) {
  const cls = (c: Column<T>) => c.kind && `c-table__${c.kind}`;
  return (
    <div className="c-list">
      <table className="c-table" aria-label={label}>
        <thead>
          <tr>{columns.map((c) => <th key={c.head} scope="col" className={cls(c)}>{c.head === 'Actions' ? <span className="visually-hidden">{c.head}</span> : c.head}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} aria-current={row.id === open ? 'true' : undefined} onClick={(e) => { if (!(e.target as Element).closest('button, a')) onOpen(row); }}>
              {columns.map((c, i) => (
                <td key={c.head} className={cls(c)}>
                  <div className={c.kind === 'acts' ? undefined : 'c-table__fit'}>
                    {i === 0 ? <button type="button" className="c-open" data-opens={row.id} onClick={() => onOpen(row)}>{c.cell(row)}</button> : c.cell(row)}
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Large cards in place of a table, for things that are best told apart by how they look. A mouse may press
 *  anywhere on one; `children` hold the button that does the same. */
export function Cards<T extends { id: string }>({ label, rows, open, jumped, onOpen, children }: {
  label: string; rows: T[]; open?: string;
  /** a link pointed at the open one, and nothing else on the page carries that */
  jumped?: boolean;
  onOpen: (row: T) => void; children: (row: T) => ReactNode;
}) {
  return (
    <ul className="c-cards" aria-label={label}>
      {rows.map((row) => (
        <li key={row.id} className="c-tile" aria-current={row.id === open ? 'true' : undefined} {...jumpTarget(!!jumped && row.id === open)}
          onClick={(e) => { if (!(e.target as Element).closest('button, a')) onOpen(row); }}>
          {children(row)}
        </li>
      ))}
    </ul>
  );
}

/** Which row's panel is open. A link's own row starts open, and counts as pointed at until another is chosen. */
export function useOpenRow(tab: Tab, jumpId?: string) {
  const [open, setOpen] = useState({ id: jumpId, jumped: !!jumpId });
  const go = (id?: string) => {
    setOpen({ id, jumped: false });
    report(addressOf({ tab, id }));
  };
  return { ...open, show: (row: { id: string }) => go(row.id), close: () => go() };
}

/** One row's details, over the end of the page. Not a dialog: the list beside it stays usable.
 *  Give it `key={id}`, so another row opens a fresh one. */
export function DetailPanel({ id, title, jumped, tabs, onClose }: {
  id: string; title: string;
  /** a link pointed here; the app moves the focus itself */
  jumped?: boolean;
  /** one is shown without a row of buttons */
  tabs: { label: string; body: ReactNode }[];
  onClose: () => void;
}) {
  const [at, setAt] = useState(tabs[0].label);
  const heading = useRef<HTMLHeadingElement>(null);
  const isTop = useTopOverlay(true);
  const close = () => {
    onClose();
    // Back to the row or card it came from.
    [...document.querySelectorAll<HTMLElement>('[data-opens]')].find((b) => b.dataset.opens === id)?.focus();
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!jumped) heading.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTop()) closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <section className="c-panel" aria-label={title} {...jumpTarget(!!jumped)}>
      <div className="c-panel__head">
        <h2 className="c-panel__title" ref={heading} tabIndex={-1}><bdi>{title}</bdi></h2>
        <button type="button" className="icon-btn" aria-label="Close" title="Close" onClick={close}><IconX size={16} /></button>
      </div>
      {tabs.length > 1 && (
        <div className="c-seg" role="group" aria-label="Details">
          {tabs.map((t) => <button key={t.label} type="button" aria-pressed={t.label === at} onClick={() => setAt(t.label)}>{t.label}</button>)}
        </div>
      )}
      <div className="c-panel__body">{(tabs.find((t) => t.label === at) ?? tabs[0]).body}</div>
    </section>
  );
}

export function KeyValue({ label, children }: { label: string; children: ReactNode }) {
  return <div className="c-kv"><span>{label}</span><span>{children}</span></div>;
}

/** Only there when something has been typed and not saved. */
export function SaveBar({ dirty, busy, onUndo, onSave, label = 'Save changes' }: { dirty: boolean; busy: boolean; onUndo: () => void; onSave: () => void; label?: string }) {
  if (!dirty) return null;
  return (
    <div className="c-savebar">
      <button type="button" className="btn" onClick={onUndo} disabled={busy}>Undo</button>
      <button type="button" className="btn btn--primary" onClick={onSave} disabled={busy}>{busy ? <><Spinner /> Saving…</> : label}</button>
    </div>
  );
}
