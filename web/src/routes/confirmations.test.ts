// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** One stray tap must not take a television off the wall: Reboot, Update, Turn off and Forget
 *  networks each ask first, and Cancel sends nothing. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { PiSettings } from './PiSettings';
import { ToastProvider } from '../ui';
import { mount } from '../../testing/dom';
import type { PiDeviceInfo } from '../types';

const device = {
  id: 'pi_1', adopted: true, hostname: 'hall', ip: '10.0.0.9', model: 'Pi 4', agentVersion: '1.0.0', online: true,
  lastSeenAt: new Date().toISOString(), rootLinked: true, displayOff: false,
  net: { link: 'ethernet', ssid: '', hasWifi: true }, networks: [],
} as unknown as PiDeviceInfo;

/** Press the LAST button with exactly this label: the dialog is drawn after the page behind it. */
async function press(label: string): Promise<void> {
  const b = [...document.body.querySelectorAll('button')].filter((x) => x.textContent?.trim() === label).pop();
  assert.ok(b, `no button called ${label}`);
  await act(async () => {
    b.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  });
}

test('each of the four asks before it does anything', async (t) => {
  const sent: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST' && String(url).includes('/command')) sent.push(JSON.parse(String(init.body)).action);
    return new Response(JSON.stringify({ devices: [device] }), { status: 200 });
  }) as typeof fetch;
  const m = await mount(createElement(ToastProvider, null, createElement(PiSettings, { device, screenName: 'Hall', badge: null, onClose: () => {} })));
  t.after(async () => {
    await m.unmount();
    globalThis.fetch = real;
  });
  const action = () => sent.filter((a) => a !== 'logs');

  for (const [button, confirm, expected] of [
    ['Reboot', 'Reboot', 'reboot'],
    ['Update', 'Update', 'reinstall'],
    ['Turn off', 'Turn off', 'display-off'],
    ['Forget networks', 'Forget networks', 'wifi-forget'],
  ]) {
    sent.length = 0;
    await press(button);
    assert.deepEqual(action(), [], `${button} went straight away`);
    await press('Cancel');
    assert.deepEqual(action(), [], `${button} went after Cancel`);
    await press(button);
    await press(confirm);
    await m.settle();
    assert.deepEqual(action(), [expected]);
  }
});
