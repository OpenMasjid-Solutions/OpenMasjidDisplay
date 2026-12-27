// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/**
 * "Add a donation QR slide": choose an appeal from OpenMasjid Donations, and the server draws the
 * card and puts it in this slideshow as a picture. Only the appeal's id is sent — the address in the
 * code is looked up by the server — so nothing here can put another link on a screen.
 */
import { useState } from 'react';
import { api } from '../api';
import { dashboardPage } from '../base';
import type { AppState, DonationAppeal, QrSlide, Timetable } from '../types';
import { Modal, Spinner, IconPlus, IconTrash } from '../ui';

const HIDDEN: Record<NonNullable<QrSlide['hidden']>, string> = {
  closed: 'This appeal is switched off in OpenMasjid Donations. The slide comes back by itself if you switch it on again.',
  'not-ready': 'This appeal can’t take payments at the moment. Check its payment account in OpenMasjid Donations.',
  offline: 'OpenMasjid Donations isn’t shared online at the moment, so phones couldn’t open the link.',
  deleted: 'This appeal is no longer in OpenMasjid Donations. You can remove the slide.',
  unavailable: 'OpenMasjid Donations isn’t available at the moment. Install it or update it in OpenMasjidOS.',
};
const KIND: Record<string, string> = { zakat: 'Zakat', tuition: 'Tuition' };

export function QrSlides({ tt, state, onAdded, onRemove }: {
  tt: Timetable;
  state: AppState;
  onAdded: (u: Timetable) => void;
  onRemove: (file: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<{ appeals: DonationAppeal[]; why: string; missing?: boolean } | null>(null);
  const [adding, setAdding] = useState('');
  const [error, setError] = useState('');
  const mine = (state.qrSlides ?? []).filter((s) => s.timetableId === tt.id);
  const hidden = mine.filter((s) => s.hidden);
  // Not installed: the app store. Otherwise the list of appeals, through OpenMasjidOS, which knows where Donations is.
  const fix = dashboardPage(state.omosBase, found?.missing ? '/store' : '/open/donations?to=/admin%3Fgo%3Dappeals');

  const load = async () => {
    setOpen(true);
    setFound(null);
    setError('');
    try {
      setFound(await api.donationAppeals());
    } catch (e) {
      setFound({ appeals: [], why: e instanceof Error ? e.message : 'Could not ask OpenMasjid Donations. Try again.' });
    }
  };
  const add = async (a: DonationAppeal) => {
    setAdding(a.id);
    setError('');
    try {
      onAdded(await api.addQrSlide(tt.id, a.id));
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add the slide.');
    } finally {
      setAdding('');
    }
  };

  return (
    <div style={{ marginBlockStart: '0.7rem' }}>
      <button type="button" className="btn btn--sm" onClick={load}><IconPlus size={14} /> Add a donation QR slide</button>
      {hidden.length > 0 && (
        <div className="list" style={{ marginBlockStart: '0.5rem' }}>
          {hidden.map((s) => (
            <div key={s.file} className="list-row">
              <div className="list-row__main">
                <div className="list-row__title">{s.title} <span className="pill">Not showing</span></div>
                <div className="list-row__sub">{HIDDEN[s.hidden!]}</div>
              </div>
              <button type="button" className="icon-btn" aria-label={`Remove the slide for ${s.title}`} onClick={() => onRemove(s.file)}><IconTrash size={16} /></button>
            </div>
          ))}
        </div>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Add a donation QR slide"
        footer={<button type="button" className="btn" onClick={() => setOpen(false)}>Close</button>}
      >
        <p className="muted" style={{ marginBlockEnd: '0.8rem' }}>
          Choose an appeal from OpenMasjid Donations. People scan the code with their phone to give. When the appeal closes, its slide goes away by itself.
        </p>
        {!found ? (
          <p className="hint"><Spinner /> Asking OpenMasjid Donations…</p>
        ) : found.why ? (
          <div role="status">
            <p style={{ marginBlockEnd: '0.8rem' }}>{found.why}</p>
            <div className="row" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn--primary btn--sm" onClick={load}>Try again</button>
              {fix && <a className="btn btn--sm" href={fix} target="_blank" rel="noreferrer">{found.missing ? 'Open the app store' : 'Open OpenMasjid Donations'}</a>}
            </div>
          </div>
        ) : (
          <div className="list">
            {found.appeals.map((a) => (
              <div key={a.id} className="list-row">
                <div className="list-row__main">
                  <div className="list-row__title">
                    {a.title} {KIND[a.type] && <span className="pill">{KIND[a.type]}</span>} {a.testMode && <span className="pill">Test mode: no real money</span>}
                  </div>
                  <div className="list-row__sub">{a.url.replace(/^https:\/\//, '')}</div>
                </div>
                {mine.some((s) => s.appealId === a.id) ? (
                  <span className="pill pill--ok">Added</span>
                ) : (
                  <button type="button" className="btn btn--primary btn--sm" aria-label={`Add ${a.title}`} disabled={!!adding} onClick={() => add(a)}>
                    {adding === a.id ? <Spinner /> : 'Add'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        {error && <div className="form-error" role="alert">{error}</div>}
      </Modal>
    </div>
  );
}
