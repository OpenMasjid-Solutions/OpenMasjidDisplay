// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
import { useState } from 'react';
import { api } from '../api';
import type { AppState, Source } from '../types';
import type { Jump } from '../jump';
import { contentLabel } from '../content';
import { Modal, Field, Toggle, Spinner, IconPlus, IconEdit, IconTrash, IconCamera, IconScreen, useToast, useUnsavedForm } from '../ui';
import { DataTable, DetailPanel, KeyValue, Page, useOpenRow } from '../console';

interface Props {
  state: AppState;
  refetch: () => Promise<void>;
  jump?: Jump;
}

const TYPE: Record<Source['type'], string> = { camera: 'Camera', hdmi: 'HDMI' };
const MODE: Record<Source['mode'], string> = { direct: 'Direct', normalize: 'Most compatible' };

export function Sources({ state, refetch, jump }: Props) {
  const toast = useToast();
  const [edit, setEdit] = useState<Source | 'new' | null>(jump?.open === 'add' ? 'new' : null);
  const [show, setShow] = useState(() => (jump?.open === 'show' && state.sources.find((s) => s.id === jump.id)) || null);
  const [confirm, setConfirm] = useState<Source | null>(null);
  const openRow = useOpenRow('sources', jump?.id);
  const shown = state.sources.find((s) => s.id === openRow.id);

  const toggleEnabled = async (s: Source) => {
    try {
      await api.updateSource(s.id, { enabled: !s.enabled });
      await refetch();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save that change.', 'error');
    }
  };
  const remove = async (s: Source) => {
    try {
      await api.deleteSource(s.id);
      setConfirm(null);
      openRow.close();
      await refetch();
      toast(`${s.name} removed.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not remove it.', 'error');
    }
  };

  return (
    <>
      <Page
        title="Media & cameras"
        sub="Cameras and HDMI devices you can show on any screen, such as the imam’s camera in an overflow room."
        action={<button className="btn btn--primary" onClick={() => setEdit('new')}><IconPlus size={16} /> Add media</button>}
        panel={shown && (
          <DetailPanel
            key={shown.id}
            id={shown.id}
            title={shown.name}
            jumped={openRow.jumped}
            onClose={openRow.close}
            tabs={[{ label: 'Overview', body: (
              <>
                <div className="c-card">
                  <KeyValue label="Type">{TYPE[shown.type]}</KeyValue>
                  <KeyValue label="Link">{maskUrl(shown.url)}</KeyValue>
                  <KeyValue label="Compatibility">{MODE[shown.mode]}</KeyValue>
                  <KeyValue label="Available to screens">{shown.enabled ? 'Yes' : 'No'}</KeyValue>
                </div>
                <div className="c-card__acts">
                  <button className="btn" onClick={() => setShow(shown)}><IconScreen size={16} /> Show on a screen</button>
                  <button className="btn" onClick={() => setEdit(shown)}><IconEdit size={16} /> Edit</button>
                  <button className="btn" onClick={() => setConfirm(shown)}><IconTrash size={16} /> Remove</button>
                </div>
              </>
            ) }]}
          />
        )}
      >
        {state.sources.length === 0 ? (
          <div className="empty-state">
            <div className="empty-art"><IconCamera size={56} /></div>
            <h3>No cameras yet</h3>
            <p>Add a camera, or a laptop connected through an HDMI box, using the link from its own settings. Then choose it on the Screens page.</p>
            <button className="btn btn--primary" onClick={() => setEdit('new')}><IconPlus size={16} /> Add your first camera</button>
          </div>
        ) : (
          <DataTable
            label="Media and cameras"
            rows={state.sources}
            open={shown?.id}
            onOpen={openRow.show}
            columns={[
              { head: 'Name', cell: (s) => <bdi>{s.name}</bdi> },
              { head: 'Type', cell: (s) => <span>{TYPE[s.type]}</span> },
              { head: 'Link', kind: 'wide', cell: (s) => <bdi>{maskUrl(s.url)}</bdi> },
              { head: 'Compatibility', kind: 'spare', cell: (s) => <span>{MODE[s.mode]}</span> },
              { head: 'Available', kind: 'acts', cell: (s) => <div><Toggle checked={s.enabled} onChange={() => toggleEnabled(s)} label={`Enable ${s.name}`} /></div> },
            ]}
          />
        )}
      </Page>

      {show && <ShowDialog source={show} state={state} refetch={refetch} onClose={() => setShow(null)} />}

      {edit && (
        <SourceModal
          src={edit === 'new' ? null : edit}
          onClose={() => setEdit(null)}
          onSaved={async () => {
            setEdit(null);
            await refetch();
          }}
        />
      )}

      <Modal
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={`Remove ${confirm?.name ?? 'this'}?`}
        footer={
          <>
            <button className="btn" onClick={() => setConfirm(null)}>Cancel</button>
            <button className="btn btn--danger" onClick={() => confirm && remove(confirm)}>Remove</button>
          </>
        }
      >
        <p className="muted">Any screen showing it will go blank until you pick something else.</p>
      </Modal>
    </>
  );
}

/** "Show on a screen", from a camera's details or a link from the dashboard. Nothing changes until it is confirmed. */
function ShowDialog({ source, state, refetch, onClose }: { source: Source; state: AppState; refetch: () => Promise<void>; onClose: () => void }) {
  const toast = useToast();
  const [tvId, setTvId] = useState('');
  useUnsavedForm(tvId);
  const [busy, setBusy] = useState(false);
  const tv = state.tvs.find((t) => t.id === tvId);
  const confirm = async () => {
    if (!tv) return;
    setBusy(true);
    try {
      await api.setTv(tv.id, { kind: 'source', id: source.id }, null);
      onClose();
      toast(`${tv.name} will show ${source.name} in a few seconds.`);
      await refetch();
    } catch (e) {
      setBusy(false);
      toast(e instanceof Error ? e.message : 'Could not switch the screen.', 'error');
    }
  };
  const why = !source.enabled ? 'It is switched off. Turn it on in the list first.' : !state.tvs.length ? 'You have no screens yet. Add one on the Screens page first.' : '';
  return (
    <Modal
      open
      onClose={onClose}
      title={`Show ${source.name} on a screen`}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn--primary" disabled={!tv || !!why || busy} onClick={() => void confirm()}>{busy ? <Spinner /> : 'Show it on this screen'}</button>
        </>
      }
    >
      {why ? <p className="muted">{why}</p> : (
        <>
          <p className="muted" style={{ marginBlockEnd: '0.8rem' }}>
            {tv
              ? <><b>{tv.name}</b> is showing <b>{contentLabel(state.statuses.find((s) => s.tvId === tv.id)?.effective ?? tv.defaultContent, state)}</b> now. Your choice stays until you change it on the Screens page.</>
              : 'Choose a screen.'}
          </p>
          <div className="chips">
            {state.tvs.map((t) => (
              <button key={t.id} type="button" aria-pressed={t.id === tvId} className={`chip${t.id === tvId ? ' is-active' : ''}`} onClick={() => setTvId(t.id)}>{t.name}</button>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}

function maskUrl(url: string): string {
  // Hide any embedded credentials in the displayed URL.
  return url.replace(/\/\/[^@/]*@/, '//•••@');
}

function SourceModal({ src, onClose, onSaved }: { src: Source | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(src?.name ?? '');
  const [type, setType] = useState<Source['type']>(src?.type ?? 'camera');
  const [url, setUrl] = useState(src?.url ?? '');
  const [mode, setMode] = useState<Source['mode']>(src?.mode ?? 'direct');
  const [quality, setQuality] = useState<Source['quality']>(src?.quality ?? '720p');
  const [enabled, setEnabled] = useState(src?.enabled ?? true);
  useUnsavedForm(name, type, url, mode, quality, enabled);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; transport?: string; message: string } | null>(null);

  const test = async () => {
    if (!/^rtsps?:\/\//i.test(url.trim()) && !/^rtmps?:\/\//i.test(url.trim())) {
      toast('Enter a camera link starting with rtsp:// or rtsps:// first.', 'error');
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      setTestResult(await api.testSource(url.trim()));
    } catch (e) {
      setTestResult({ ok: false, message: e instanceof Error ? e.message : 'Test failed.' });
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    if (!/^rtsps?:\/\//i.test(url.trim()) && !/^rtmps?:\/\//i.test(url.trim())) {
      toast('Enter a camera link starting with rtsp:// or rtsps:// (e.g. rtsp://192.168.1.50:554/stream1)', 'error');
      return;
    }
    setBusy(true);
    try {
      const body = { name: name.trim() || (type === 'hdmi' ? 'HDMI' : 'Camera'), type, url: url.trim(), mode, quality, enabled };
      if (src) await api.updateSource(src.id, body);
      else await api.createSource(body);
      onSaved();
      toast(src ? 'Changes saved.' : 'Added. Choose it on the Screens page to show it.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save.', 'error');
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      windowed
      onClose={onClose}
      title={src ? `Edit ${src.name}` : 'Add a camera or HDMI device'}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn--primary" onClick={save} disabled={busy}>{src ? 'Save' : 'Add'}</button>
        </>
      }
    >
      <div className="grid2">
        <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Imam camera" /></Field>
        <Field label="Type">
          <select className="select" value={type} onChange={(e) => setType(e.target.value as Source['type'])}>
            <option value="camera">Camera</option>
            <option value="hdmi">HDMI device</option>
          </select>
        </Field>
      </div>
      <Field label="Link" hint="Copy it from the camera’s or HDMI box’s own settings. It starts with rtsp:// or rtsps://. Any password in it is kept private.">
        <input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="rtsp://user:pass@192.168.1.50:554/stream1  ·  or  rtsps://…" />
        <p className="hint" style={{ marginBlockStart: '0.4rem', lineHeight: 1.5 }}>
          <strong>UniFi cameras:</strong> in UniFi Protect open the camera’s settings, turn on <strong>RTSP</strong> (it’s off by default), and paste the link it shows. If that link won’t connect, switch the option below to <em>Most compatible</em>.
        </p>
        {/* Not a nicety. A camera's top stream is often 4MP or 4K at 30fps, and that is past what a
            Raspberry Pi can decode in software — measured on a Pi 3 with a 2688x1512 camera, it
            managed 6 frames a second and the camera hung up on it every half minute. The same Pi on
            a 1080p or 720p stream is comfortable. Most cameras publish several streams at once, so
            this costs the masjid nothing but knowing to pick one. */}
        <p className="hint" style={{ marginBlockStart: '0.4rem', lineHeight: 1.5 }}>
          <strong>Pick the 1080p or 720p stream, not the highest one.</strong> Most cameras publish
          the same picture at two or three sizes at the same time — often labelled High, Medium and
          Low. A 4K or 4-megapixel stream is more than a Raspberry Pi screen can keep up with, and it
          shows: the picture stutters and the camera keeps dropping the connection. The smaller
          stream looks the same on a television across a hall and plays smoothly. On UniFi, the
          camera’s RTSP settings let you switch each stream on separately and give you a link for
          each one.
        </p>
        <div className="row" style={{ gap: '0.6rem', marginBlockStart: '0.5rem', alignItems: 'center' }}>
          <button type="button" className="btn btn--ghost btn--sm" onClick={test} disabled={testing}>{testing ? <><Spinner /> Testing…</> : 'Test connection'}</button>
          {testResult && (
            <span className={testResult.ok ? 'c-ok' : 'c-bad'}>
              {testResult.ok ? `✓ ${testResult.message}` : `✗ ${testResult.message}`}
            </span>
          )}
        </div>
        {testResult && testResult.ok && testResult.transport === 'udp' && (
          <p className="hint" style={{ marginBlockStart: '0.3rem' }}>If a screen won’t show this camera, choose <em>Most compatible</em> below.</p>
        )}
      </Field>
      <div className="grid2">
        <Field label="Compatibility" hint="Try Direct first. If a screen stays blank, or for UniFi cameras, choose Most compatible. It makes the server work harder.">
          <select className="select" value={mode} onChange={(e) => setMode(e.target.value as Source['mode'])}>
            <option value="direct">Direct</option>
            <option value="normalize">Most compatible</option>
          </select>
        </Field>
        <Field label="Picture quality" hint="Used only with Most compatible. 720p is best for a Raspberry Pi.">
          <select className="select" value={quality} onChange={(e) => setQuality(e.target.value as Source['quality'])}>
            <option value="720p">720p</option>
            <option value="1080p">1080p (Full HD)</option>
          </select>
        </Field>
      </div>
      <div className="row-between" style={{ padding: '0.3rem 0' }}>
        <span className="label" style={{ margin: 0 }}>Available to screens</span>
        <Toggle checked={enabled} onChange={setEnabled} label="Enabled" />
      </div>
    </Modal>
  );
}
