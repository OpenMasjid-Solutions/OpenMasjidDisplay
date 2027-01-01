// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
import { useState } from 'react';
import { api } from '../api';
import type { AppState, ScheduleRule, ContentRef } from '../types';
import { contentOptions, ContentPicker, contentLabel, DAYS } from '../content';
import { Modal, Field, Toggle, IconPlus, IconEdit, IconTrash, IconCalendar, useToast, useUnsavedForm } from '../ui';
import { DataTable, DetailPanel, KeyValue, Page, useOpenRow } from '../console';

interface Props {
  state: AppState;
  refetch: () => Promise<void>;
}

export function Schedules({ state, refetch }: Props) {
  const toast = useToast();
  const [edit, setEdit] = useState<ScheduleRule | 'new' | null>(null);
  const [confirm, setConfirm] = useState<ScheduleRule | null>(null);
  const openRow = useOpenRow('schedules');
  const shown = state.schedules.find((r) => r.id === openRow.id);

  const toggle = async (r: ScheduleRule) => {
    try {
      await api.updateSchedule(r.id, { enabled: !r.enabled });
      await refetch();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not update the rule.', 'error');
    }
  };
  const remove = async (r: ScheduleRule) => {
    try {
      await api.deleteSchedule(r.id);
      setConfirm(null);
      openRow.close();
      await refetch();
      toast('Schedule removed.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not remove the rule.', 'error');
    }
  };

  const daySummary = (days: number[]) => {
    if (days.length === 7) return 'Every day';
    if (days.length === 0) return 'No days';
    return [...days].sort((a, b) => a - b).map((d) => DAYS[d]).join(', ');
  };
  const targetSummary = (t: string[]) =>
    t.includes('*') ? 'All screens' : t.map((id) => state.tvs.find((tv) => tv.id === id)?.name ?? '?').join(', ');

  return (
    <>
      <Page
        title="Schedule"
        sub="Change screens automatically, such as the imam’s camera during Jumu'ah, then back to the timetable."
        action={<button className="btn btn--primary" onClick={() => setEdit('new')}><IconPlus size={16} /> New rule</button>}
        panel={shown && (
          <DetailPanel
            key={shown.id}
            id={shown.id}
            title={shown.name}
            onClose={openRow.close}
            tabs={[{ label: 'Overview', body: (
              <>
                <div className="c-card">
                  <KeyValue label="Shows">{contentLabel(shown.content, state)}</KeyValue>
                  <KeyValue label="On">{targetSummary(shown.targets)}</KeyValue>
                  <KeyValue label="Days">{daySummary(shown.days)}</KeyValue>
                  <KeyValue label="Time">{shown.start}–{shown.end}</KeyValue>
                  <KeyValue label="Priority">{shown.priority}</KeyValue>
                  <KeyValue label="Switched on">{shown.enabled ? 'Yes' : 'No'}</KeyValue>
                </div>
                <div className="c-card__acts">
                  <button className="btn btn--primary" onClick={() => setEdit(shown)}><IconEdit size={16} /> Edit</button>
                  <button className="btn" onClick={() => setConfirm(shown)}><IconTrash size={16} /> Delete</button>
                </div>
              </>
            ) }]}
          />
        )}
      >
        {state.schedules.length === 0 ? (
          <div className="empty-state">
            <div className="empty-art"><IconCalendar size={56} /></div>
            <h3>Nothing scheduled yet</h3>
            <p>A rule changes your screens by itself at set times each week. You can still change any screen by hand on the Screens page.</p>
            <button className="btn btn--primary" onClick={() => setEdit('new')}><IconPlus size={16} /> Create your first rule</button>
          </div>
        ) : (
          <DataTable
            label="Schedule rules"
            rows={state.schedules}
            open={shown?.id}
            onOpen={openRow.show}
            columns={[
              { head: 'Name', cell: (r) => <bdi>{r.name}</bdi> },
              { head: 'Days', kind: 'wide', cell: (r) => <span>{daySummary(r.days)}</span> },
              { head: 'Time', cell: (r) => <span>{r.start}–{r.end}</span> },
              { head: 'Shows', kind: 'wide', cell: (r) => <bdi>{contentLabel(r.content, state)}</bdi> },
              { head: 'On', kind: 'spare', cell: (r) => <bdi>{targetSummary(r.targets)}</bdi> },
              { head: 'Switched on', kind: 'acts', cell: (r) => <div><Toggle checked={r.enabled} onChange={() => toggle(r)} label={`Enable ${r.name}`} /></div> },
            ]}
          />
        )}
      </Page>

      {edit && (
        <ScheduleModal
          state={state}
          rule={edit === 'new' ? null : edit}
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
        title={`Delete ${confirm?.name ?? 'rule'}?`}
        footer={
          <>
            <button className="btn" onClick={() => setConfirm(null)}>Cancel</button>
            <button className="btn btn--danger" onClick={() => confirm && remove(confirm)}>Delete</button>
          </>
        }
      >
        <p className="muted">Screens go back to what they normally show within a few seconds.</p>
      </Modal>
    </>
  );
}

function ScheduleModal({ state, rule, onClose, onSaved }: { state: AppState; rule: ScheduleRule | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const options = contentOptions(state);
  const [name, setName] = useState(rule?.name ?? 'Jumu\'ah camera');
  const [content, setContent] = useState<ContentRef>(rule?.content ?? { kind: 'off' });
  const [targets, setTargets] = useState<string[]>(rule?.targets ?? ['*']);
  const [days, setDays] = useState<number[]>(rule?.days ?? [5]);
  const [start, setStart] = useState(rule?.start ?? '13:00');
  const [end, setEnd] = useState(rule?.end ?? '14:00');
  const [priority, setPriority] = useState(rule?.priority ?? 0);
  useUnsavedForm(name, content, targets, days, start, end, priority);
  const [busy, setBusy] = useState(false);

  const allScreens = targets.includes('*');
  const toggleDay = (d: number) => setDays((p) => (p.includes(d) ? p.filter((x) => x !== d) : [...p, d]));
  const toggleTarget = (id: string) => setTargets((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p.filter((x) => x !== '*'), id]));

  const save = async () => {
    setBusy(true);
    try {
      const body = { name: name.trim() || 'Schedule', content, targets: targets.length ? targets : ['*'], days, start, end, priority };
      if (rule) await api.updateSchedule(rule.id, body);
      else await api.createSchedule(body);
      onSaved();
      toast(rule ? 'Rule saved.' : 'Rule created.');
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
      title={rule ? 'Edit rule' : 'New schedule rule'}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn--primary" onClick={save} disabled={busy}>{rule ? 'Save' : 'Create'}</button>
        </>
      }
    >
      <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>

      <Field label="Show"><ContentPicker options={options} value={content} onChange={setContent} /></Field>

      <Field label="On which screens">
        <div className="chips">
          <button className={`chip${allScreens ? ' is-active' : ''}`} onClick={() => setTargets(['*'])}>All screens</button>
          {state.tvs.map((tv) => (
            <button key={tv.id} className={`chip${!allScreens && targets.includes(tv.id) ? ' is-active' : ''}`} onClick={() => toggleTarget(tv.id)}>{tv.name}</button>
          ))}
        </div>
      </Field>

      <Field label="On these days">
        <div className="daygrid">
          {DAYS.map((d, i) => (
            <button key={i} className={days.includes(i) ? 'is-on' : ''} onClick={() => toggleDay(i)}>{d}</button>
          ))}
        </div>
      </Field>

      <div className="grid2">
        <Field label="From"><input className="input" type="time" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="Until" hint="If this is earlier than “From”, it carries on past midnight."><input className="input" type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
      </div>

      <Field label="Priority" hint="If two rules overlap, the higher number wins.">
        <input className="input" type="number" min={0} max={100} value={priority} onChange={(e) => setPriority(Number(e.target.value))} style={{ width: '7rem' }} />
      </Field>
    </Modal>
  );
}
