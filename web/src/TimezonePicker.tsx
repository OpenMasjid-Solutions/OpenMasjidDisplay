// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
import { useState } from 'react';
import { TIMEZONES, otherZones } from './timezones';

const TYPE_IT = ':type'; // no zone name can contain a colon

/** The time zone control: the common ones by their familiar names, then every other one, then a box
 *  to type a name in. `blank` is what choosing nothing means here, in words. */
export function TimezonePicker({ value, blank, onChange }: { value: string; blank: string; onChange: (zone: string) => void }) {
  const [typing, setTyping] = useState(false);
  return (
    <>
      <select
        className="select"
        value={typing ? TYPE_IT : value}
        onChange={(e) => {
          setTyping(e.target.value === TYPE_IT);
          if (e.target.value !== TYPE_IT) onChange(e.target.value);
        }}
      >
        <option value="">{blank}</option>
        <optgroup label="Common">
          {TIMEZONES.map((z) => <option key={z.id} value={z.id}>{z.label}</option>)}
        </optgroup>
        <optgroup label="All others">
          {otherZones(typing ? '' : value).map((z) => <option key={z.id} value={z.id}>{z.label}</option>)}
        </optgroup>
        <option value={TYPE_IT}>Type a time zone name…</option>
      </select>
      {typing && (
        <input
          className="input"
          style={{ marginBlockStart: '0.4rem' }}
          aria-label="Time zone name"
          placeholder="e.g. Pacific/Auckland"
          spellCheck={false}
          value={value}
          onChange={(e) => onChange(e.target.value.trim())}
        />
      )}
    </>
  );
}
