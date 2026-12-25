// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
// A curated list of common time zones, labelled by their abbreviation (EST, PDT,
// PKT…) so a volunteer can recognise theirs. The VALUE is the IANA name the
// prayer engine needs; the label just leads with the abbreviation. Every other zone the
// browser knows is offered under these, and any valid name can be typed.
export interface ZoneOption {
  id: string;
  label: string;
}

export const TIMEZONES: ZoneOption[] = [
  // North America
  { id: 'America/New_York', label: 'EST/EDT — Eastern (New York, Toronto)' },
  { id: 'America/Halifax', label: 'AST/ADT — Atlantic Canada (Halifax)' },
  { id: 'America/St_Johns', label: 'NST/NDT — Newfoundland (St John’s)' },
  { id: 'America/Chicago', label: 'CST/CDT — Central (Chicago, Dallas)' },
  { id: 'America/Denver', label: 'MST/MDT — Mountain (Denver)' },
  { id: 'America/Phoenix', label: 'MST — Arizona (Phoenix, no DST)' },
  { id: 'America/Los_Angeles', label: 'PST/PDT — Pacific (Los Angeles)' },
  { id: 'America/Anchorage', label: 'AKST/AKDT — Alaska' },
  { id: 'Pacific/Honolulu', label: 'HST — Hawaii' },
  { id: 'America/Mexico_City', label: 'CST — Central Mexico (Mexico City)' },
  { id: 'America/Sao_Paulo', label: 'BRT — Brazil (São Paulo)' },
  // Europe / Africa
  { id: 'Europe/London', label: 'GMT/BST — UK (London)' },
  { id: 'Europe/Dublin', label: 'GMT/IST — Ireland (Dublin)' },
  { id: 'Europe/Athens', label: 'EET/EEST — Greece (Athens)' },
  { id: 'Europe/Helsinki', label: 'EET/EEST — Finland (Helsinki)' },
  { id: 'Europe/Paris', label: 'CET/CEST — Central Europe (Paris, Berlin)' },
  { id: 'Europe/Istanbul', label: 'TRT — Turkey (Istanbul)' },
  { id: 'Europe/Moscow', label: 'MSK — Moscow' },
  { id: 'Africa/Cairo', label: 'EET — Egypt (Cairo)' },
  { id: 'Africa/Lagos', label: 'WAT — West Africa (Lagos)' },
  { id: 'Africa/Casablanca', label: 'WET — Morocco (Casablanca)' },
  { id: 'Africa/Nairobi', label: 'EAT — East Africa (Nairobi, Mogadishu)' },
  { id: 'Africa/Johannesburg', label: 'SAST — South Africa' },
  // Middle East / Asia / Oceania
  { id: 'Asia/Dubai', label: 'GST — Gulf (Dubai, Abu Dhabi)' },
  { id: 'Asia/Riyadh', label: 'AST — Arabia (Riyadh, Makkah)' },
  { id: 'Asia/Tehran', label: 'IRST — Iran (Tehran)' },
  { id: 'Asia/Kabul', label: 'AFT — Afghanistan (Kabul)' },
  { id: 'Asia/Karachi', label: 'PKT — Pakistan (Karachi)' },
  { id: 'Asia/Kolkata', label: 'IST — India (Delhi, Mumbai)' },
  { id: 'Asia/Colombo', label: 'SLST — Sri Lanka (Colombo)' },
  { id: 'Asia/Kathmandu', label: 'NPT — Nepal (Kathmandu)' },
  { id: 'Asia/Dhaka', label: 'BST — Bangladesh (Dhaka)' },
  { id: 'Asia/Jakarta', label: 'WIB — Indonesia (Jakarta)' },
  { id: 'Asia/Kuala_Lumpur', label: 'MYT — Malaysia (Kuala Lumpur)' },
  { id: 'Asia/Singapore', label: 'SGT — Singapore' },
  { id: 'Australia/Sydney', label: 'AEST/AEDT — Eastern Australia (Sydney)' },
  { id: 'Australia/Brisbane', label: 'AEST — Queensland (Brisbane, no DST)' },
  { id: 'Australia/Adelaide', label: 'ACST/ACDT — South Australia (Adelaide)' },
  { id: 'Australia/Perth', label: 'AWST — Western Australia (Perth)' },
  { id: 'Pacific/Auckland', label: 'NZST/NZDT — New Zealand (Auckland)' },
];

/** Every other zone this browser knows, then the current value if it is on neither list, so a
 *  hand-set zone is never silently lost. */
export function otherZones(current: string): ZoneOption[] {
  const listed = new Set(TIMEZONES.map((t) => t.id));
  // Not in the ES2020 types, and missing altogether from a browser older than 2022.
  const all = (Intl as { supportedValuesOf?: (key: 'timeZone') => string[] }).supportedValuesOf?.('timeZone') ?? [];
  const rest = all.filter((id) => !listed.has(id));
  if (current && !listed.has(current) && !rest.includes(current)) rest.push(current);
  return rest.map((id) => ({ id, label: id.replace(/_/g, ' ') }));
}

/** Is this a name the prayer engine can use? */
export function validZone(id: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: id });
    return true;
  } catch {
    return false;
  }
}

/** The zone of the computer the admin is sitting at — nearly always the masjid's own. */
export function browserZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
}

/** Why a timetable cannot be saved with this zone, or null. A blank one was drawn in the server's
 *  clock, which is UTC: every prayer time on the wall was hours out and nothing said so. */
export function zoneProblem(zone: string, hasLocation: boolean): string | null {
  if (!zone) return hasLocation ? 'Choose your masjid’s time zone. Without it every prayer time would be wrong.' : null;
  return validZone(zone) ? null : `“${zone}” is not a time zone. Use a name such as Pacific/Auckland, or pick one from the list.`;
}
