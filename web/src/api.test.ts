// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** A wrong password or PIN says so. All of them used to read "Please sign in.", on the sign-in page. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { api, volApi, setUnauthHandler } from './api';

test('a refused password, code or PIN shows the server’s own words and leaves the form alone', async (t) => {
  let signedOut = 0;
  setUnauthHandler(() => signedOut++);
  const real = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = real;
    setUnauthHandler(() => {});
  });
  const answer = (error?: string) => {
    globalThis.fetch = async () => new Response(error ? JSON.stringify({ error }) : 'nope', { status: 401 });
  };

  answer('Incorrect password.');
  await assert.rejects(api.login('x'), /^Error: Incorrect password\.$/);
  answer('That code does not match the one on the television.');
  await assert.rejects(api.setup('x', '1'), /does not match the one on the television/);
  answer('Wrong PIN.');
  await assert.rejects(volApi.login('1234'), /Wrong PIN/);
  assert.equal(signedOut, 0);

  answer();
  await assert.rejects(api.state(), /Please sign in/);
  assert.equal(signedOut, 1, 'a session that ended still goes back to the sign-in page');
});
