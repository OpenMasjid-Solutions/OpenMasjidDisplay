// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions
/** Slideshow pictures managed by message, driven over HTTP through the real API handler. */
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Orchestrator } from './orchestrator';
import type { Store as StoreType } from './store';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'omd-slides-'));
const SECRET = 'slides-test-secret';
process.env.OPENMASJID_APP_SECRET = SECRET;
process.env.OPENMASJID_BASE_URL = 'http://platform.invalid';
process.env.DATA_DIR = DIR;

// config reads the environment when it is first required.
const { Store } = require('./store') as typeof import('./store');
const { createApi } = require('./api') as typeof import('./api');
const { FabricCommands, COMMAND_IDS } = require('./fabricCommands') as typeof import('./fabricCommands');
const { SlideCommands, parseSelection, toCleanPng, SLIDE_MAX_BYTES, SLIDE_BODY_MAX } = require('./slideCommands') as typeof import('./slideCommands');
const { normTimetable } = require('./validate') as typeof import('./validate');
const { saveAnnouncement } = require('./render/background') as typeof import('./render/background');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const HEADERS = { 'x-openmasjid-app-secret': SECRET, 'x-openmasjid-caller-app': 'omos:platform' };
const uploads = path.join(DIR, 'uploads');
const files = () => (fs.existsSync(uploads) ? fs.readdirSync(uploads).sort() : []);

let store: StoreType;
let server: http.Server;
let url = '';
let handler: ReturnType<typeof createApi>;
/** How many pictures reached the converter: a refused one must not. */
let converted = 0;
let convert = async (): Promise<Buffer | null> => PNG;

before(async () => {
  store = new Store();
  server = http.createServer((req, res) => void handler(req, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/fabric/commands/run`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  fs.rmSync(DIR, { recursive: true, force: true });
});

const tt = (name: string, id: string) => ({ ...normTimetable({ name, timezone: 'UTC' }), id });
beforeEach(() => {
  fs.rmSync(uploads, { recursive: true, force: true });
  converted = 0;
  convert = async () => PNG;
  // A new one each time: the route takes 60 calls a minute, and all of these come from one address.
  const slides = new SlideCommands(store, () => (converted++, convert()));
  handler = createApi({
    store,
    orchestrator: { getStatuses: () => [] } as unknown as Orchestrator,
    volunteer: async () => {},
    commands: new FabricCommands({ store, slides }),
  });
  store.update((db) => {
    db.timetables = [tt('Main hall', 'tt_main')];
    db.qrSlides = [];
  });
});

type Reply = { status: number; ok: boolean; text: string; error: string } & Record<string, any>;
async function run(command: string, body: object = {}, headers: Record<string, string> = HEADERS): Promise<Reply> {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ command, ...body }) });
  return { status: r.status, ...((await r.json()) as object) } as Reply;
}
const images = (id = 'tt_main') => store.db.timetables.find((t) => t.id === id)!.announcements?.images ?? [];
/** Put `n` pictures called p1, p2… on a timetable, on disk and in the store. */
function fill(n: number, id = 'tt_main'): string[] {
  const made = Array.from({ length: n }, (_, i) => saveAnnouncement(id, 'image/png', PNG, `p${i + 1}.png`));
  store.update((db) => {
    db.timetables.find((t) => t.id === id)!.announcements = { enabled: true, images: made, start: '', end: '', everySeconds: 60, forSeconds: 20, imageSeconds: 8 };
  });
  return made;
}
const picture = (bytes: Buffer, extra: object = {}) => ({ attachment: { mimeType: 'image/jpeg', base64: bytes.toString('base64'), ...extra } });

test('the manifest offers exactly the commands we serve, with the first number unchanged', () => {
  const yaml = fs.readFileSync(path.join(__dirname, '..', '..', 'manifest.yaml'), 'utf8').replace(/\r/g, '');
  const block = /^commands:\n([\s\S]*?)^\w/m.exec(yaml)![1];
  assert.deepEqual([...block.matchAll(/^ {2}- id: (\S+)/gm)].map((m) => m[1]), [...COMMAND_IDS]);
  assert.match(block, /- id: slides-remove[\s\S]*?confirm: true/);
});

// ── who may call ─────────────────────────────────────────────────────────────

test('nobody but the platform can run them, or send a large body', async () => {
  const [file] = fill(1);
  for (const headers of [{}, { ...HEADERS, 'x-openmasjid-app-secret': 'no' }, { ...HEADERS, 'x-openmasjid-caller-app': 'donations' }, { ...HEADERS, 'x-forwarded-for': '1.2.3.4' }]) {
    for (const c of ['slides-list', 'slides-add', 'slides-remove']) assert.equal((await run(c, { text: 'all' }, headers as Record<string, string>)).status, 403);
    assert.equal((await run('slides-add', picture(Buffer.alloc(20_000)), headers as Record<string, string>)).status, 413, 'refused by size, unread');
  }
  assert.deepEqual(images(), [file]);
});

// ── list ─────────────────────────────────────────────────────────────────────

test('list: numbered, with where each came from and when, or says there are none', async () => {
  assert.equal((await run('slides-list')).text, 'No slideshow images on Main hall yet.');
  const made = fill(2);
  const plain = saveAnnouncement('tt_main', 'image/png', PNG);
  store.update((db) => {
    db.timetables[0].announcements!.images.push(plain);
    db.qrSlides = [{ timetableId: 'tt_main', file: made[1], appealId: 'a', title: 'Roof fund', type: 'donation', url: 'https://x.org/a' }];
  });
  fs.utimesSync(path.join(uploads, made[0]), new Date('2026-12-01T12:00:00Z'), new Date('2026-12-01T12:00:00Z'));
  const r = await run('slides-list');
  assert.match(r.text, /\n1\. p1 \(source: uploaded, added Dec 1, 2026\)\n2\. Roof fund \(source: donation QR, added /);
  assert.match(r.text, /\n3\. Unnamed picture \(source: uploaded/);
  assert.deepEqual(r.slides.map((s: { id: string }) => s.id), images());
});

test('list: a long slideshow stays under the platform limit and says what it left out', async () => {
  fill(30);
  const r = await run('slides-list');
  assert.ok(r.text.length <= 1000, String(r.text.length));
  assert.match(r.text, /…and \d+ more/);
  assert.equal(r.slides.length, 30);
});

test('which timetable: by id, by name in any case, or asked for', async () => {
  store.update((db) => void (db.timetables = [tt('Hall', 'tt_a'), tt('Hall 2', 'tt_b')]));
  const ask = await run('slides-list');
  assert.equal(ask.ok, true);
  assert.match(ask.text, /• Hall\n• Hall 2/);
  assert.deepEqual(ask.timetables, [{ id: 'tt_a', name: 'Hall' }, { id: 'tt_b', name: 'Hall 2' }]);
  // The plain answer comes back with the token.
  assert.equal((await run('slides-list', { text: 'hall 2', followUpToken: ask.followUp.token })).timetable.id, 'tt_b');
  assert.equal((await run('slides-list', { timetable: 'tt_a' })).timetable.id, 'tt_a');
  assert.equal((await run('slides-list', { timetable: 'HALL' })).timetable.id, 'tt_a');

  const [a, b] = [fill(2, 'tt_a'), fill(2, 'tt_b')];
  for (const body of [{ text: '1' }, { text: 'Hall 2' }, { text: 'Hallway 1' }, { selection: '1' }, { timetable: 'Kitchen', selection: 'all' }]) {
    assert.equal((await run('slides-remove', body)).ok, false, JSON.stringify(body));
  }
  assert.deepEqual([images('tt_a'), images('tt_b')], [a, b], 'a guess removes nothing');
  await run('slides-remove', { text: 'Hall 2 1' });
  assert.deepEqual([images('tt_a'), images('tt_b')], [a, [b[1]]]);

  store.update((db) => void (db.timetables = [tt('Hall', 'tt_a'), tt('hall', 'tt_b')]));
  const twice = await run('slides-add', { text: 'hall', ...picture(PNG) });
  assert.equal(twice.ok, false);
  assert.match(twice.error, /More than one[\s\S]*tt_a[\s\S]*tt_b/);
  store.update((db) => void (db.timetables = []));
  assert.match((await run('slides-list')).error, /no timetable yet/);
});

// ── add ──────────────────────────────────────────────────────────────────────

test('add: stored under its name, the slideshow switched on, and the number confirmed', async () => {
  const r = await run('slides-add', picture(PNG, { filename: '../../Eid Prayer.final.JPG' }));
  assert.equal(r.text, 'Added as picture 1 on Main hall. The slideshow was off, so it is now on, showing 1 picture.');
  assert.equal(r.slide.title, 'Eid-Prayer-final');
  assert.deepEqual(files(), images());
  const a = store.db.timetables[0].announcements!;
  assert.deepEqual([a.enabled, a.everySeconds, a.forSeconds, a.imageSeconds], [true, 60, 20, 8]);
  assert.equal((await run('slides-add', { text: 'main hall', ...picture(PNG) })).text, 'Added as picture 2 on Main hall.');
});

test('add: only JPEG, PNG and WebP bytes, whatever the label says', async () => {
  const bad: Record<string, Buffer> = {
    svg: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
    html: Buffer.from('<!doctype html><script>alert(1)</script>'),
    gif: Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1'),
    pdf: Buffer.from('%PDF-1.7'),
    playlist: Buffer.from('#EXTM3U\nhttp://127.0.0.1/secret'),
    wav: Buffer.from('RIFF\0\0\0\0WAVEfmt ', 'latin1'),
  };
  for (const [name, bytes] of Object.entries(bad)) {
    const r = await run('slides-add', picture(bytes, { mimeType: 'image/png', filename: 'a.png' }));
    assert.equal(r.ok, false, name);
    assert.match(r.error, /JPG, PNG or WebP/, name);
  }
  for (const attachment of [undefined, null, 'x', {}, { base64: 5 }, { base64: `data:image/png;base64,${PNG.toString('base64')}` }]) {
    assert.equal((await run('slides-add', { attachment })).ok, false);
  }
  const huge = Buffer.from(PNG);
  huge.writeUInt32BE(8000, 16);
  huge.writeUInt32BE(8000, 20);
  assert.match((await run('slides-add', picture(huge))).error, /8000×8000/);
  assert.equal(converted, 0, 'none of them reached the converter');
  assert.deepEqual([files(), images()], [[], []]);
});

test('add: 5 MB is accepted, one byte more is not, and a far larger body gets the same words', async () => {
  const at = Buffer.alloc(SLIDE_MAX_BYTES);
  PNG.copy(at);
  assert.equal((await run('slides-add', picture(at))).ok, true);
  for (const size of [SLIDE_MAX_BYTES + 1, SLIDE_BODY_MAX]) {
    const over = Buffer.alloc(size);
    PNG.copy(over);
    const r = await run('slides-add', picture(over));
    assert.deepEqual([r.status, r.ok, r.error], [200, false, 'That picture is too large. Please send one under 5 MB.']);
  }
  assert.equal(images().length, 1);
});

test('add: a full slideshow, a picture that will not open, a preview, and a timetable that goes', async () => {
  convert = async () => null;
  assert.match((await run('slides-add', picture(PNG))).error, /could not be opened/);
  convert = async () => PNG;
  const dry = await run('slides-add', { dryRun: true, ...picture(PNG) });
  assert.equal(dry.dryRun, true);
  assert.deepEqual([files(), images()], [[], []]);
  convert = async () => {
    store.update((db) => void (db.timetables = []));
    return PNG;
  };
  assert.match((await run('slides-add', picture(PNG))).error, /no longer exists/);
  assert.deepEqual(files(), []);

  store.update((db) => void (db.timetables = [tt('Main hall', 'tt_main')]));
  convert = async () => PNG;
  fill(29);
  // Two at once for the last place: the second is counted after the first has landed.
  const both = await Promise.all([run('slides-add', picture(PNG)), run('slides-add', picture(PNG))]);
  assert.deepEqual(both.map((r) => r.ok).sort(), [false, true]);
  assert.deepEqual([images().length, files().length], [30, 30]);
});

test('the real converter: WebP and a sideways phone photo become plain upright PNGs', { skip: spawnSync('ffmpeg', ['-version']).error ? 'no ffmpeg here' : false }, async () => {
  const make = (...args: string[]) => spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=2400x1200', '-frames:v', '1', ...args, 'pipe:1'], { maxBuffer: 1 << 26 }).stdout;
  const size = (b: Buffer | null) => b && [b.readUInt32BE(16), b.readUInt32BE(20)];
  assert.deepEqual(size(await toCleanPng(make('-c:v', 'libwebp', '-f', 'webp'), 'image/webp')), [1920, 960]);

  const jpg = make('-c:v', 'mjpeg', '-f', 'image2pipe');
  const note = Buffer.from('SECRETPLACE\0');
  const tiff = Buffer.alloc(38);
  tiff.write('II*\0', 0, 'latin1');
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(2, 8);
  // A description standing in for the place, then "turn me a quarter".
  [[0x010e, 2, note.length, 38], [0x0112, 3, 1, 6]].forEach(([tag, type, count, value], i) => {
    tiff.writeUInt16LE(tag, 10 + i * 12);
    tiff.writeUInt16LE(type, 12 + i * 12);
    tiff.writeUInt32LE(count, 14 + i * 12);
    tiff.writeUInt32LE(value, 18 + i * 12);
  });
  const app1 = Buffer.concat([Buffer.from('Exif\0\0'), tiff, note]);
  const len = Buffer.alloc(2);
  len.writeUInt16BE(app1.length + 2);
  const photo = Buffer.concat([jpg.subarray(0, 2), Buffer.from([0xff, 0xe1]), len, app1, jpg.subarray(2)]);
  const out = await toCleanPng(photo, 'image/jpeg');
  assert.deepEqual(size(out), [960, 1920]);
  assert.ok(photo.includes('SECRETPLACE') && !out!.includes('SECRETPLACE'));
  assert.equal(await toCleanPng(Buffer.from('RIFF\0\0\0\0WEBPjunk', 'latin1'), 'image/webp'), null);
});

// ── remove ───────────────────────────────────────────────────────────────────

test('which pictures: every way of saying it', () => {
  const cases: [string, number[]][] = [
    ['1', [1]], ['1,3', [1, 3]], ['1 and 3', [1, 3]], ['#5', [5]], ['3, 1 , #1', [1, 3]], ['1, 2 and 5', [1, 2, 5]], [' ALL ', [1, 2, 3, 4, 5]],
  ];
  for (const [raw, want] of cases) assert.deepEqual(parseSelection(raw, 5), want, raw);
  for (const raw of ['', '0', '6', '1,6', '-1', '1-3', '1.5', 'one', 'all 1', '1e0', '#', '99999']) {
    const r = parseSelection(raw, 5);
    assert.equal(typeof r, 'string', raw);
    assert.match(String(r), /1 to 5/, raw);
  }
});

test('remove: the ones chosen go from the list and the disk, and nothing else does', async () => {
  const [a, b, c, d] = fill(4);
  // An alert card shares the folder and the name pattern, and is not a slideshow picture.
  fs.writeFileSync(path.join(uploads, 'tt_main.ann.parking-0.png'), PNG);
  const r = await run('slides-remove', { text: '1 and 3' });
  assert.match(r.text, /^Removed 2 pictures from Main hall:\n\n1\. p1 [^\n]*\n3\. p3 [^\n]*\n\n2 pictures left\.$/);
  assert.deepEqual([r.removed.map((s: { id: string }) => s.id), r.remaining], [[a, c], 2]);
  assert.deepEqual(images(), [b, d]);
  assert.deepEqual(files(), [b, d, 'tt_main.ann.parking-0.png'].sort());

  assert.match((await run('slides-remove', { text: '2,3' })).error, /no picture 3\. Choose from 1 to 2\./);
  assert.deepEqual(images(), [b, d], 'one bad number removes nothing');
  assert.equal((await run('slides-remove', { selection: [1, 2] })).remaining, 0);
  assert.deepEqual([images(), files()], [[], ['tt_main.ann.parking-0.png']]);
  assert.match((await run('slides-remove', { text: 'all' })).error, /^No slideshow images/);
});

test('remove: a preview names them and changes nothing, and "expect" catches a list that moved', async () => {
  const [a, b, c] = fill(3);
  const dry = await run('slides-remove', { selection: '2', dryRun: true });
  assert.match(dry.text, /will remove 1 of 3 pictures[\s\S]*2\. p2[\s\S]*Nothing has been removed yet/);
  assert.deepEqual([dry.slides.map((s: { id: string }) => s.id), dry.remaining], [[b], 2]);
  assert.equal((await run('slides-remove', { selection: 'all', dryRun: 'false' })).dryRun, true, 'an unclear flag never deletes');
  assert.deepEqual([images(), files()], [[a, b, c], [a, b, c].sort()]);

  await run('slides-remove', { selection: '1' }); // somebody else, before the YES
  assert.match((await run('slides-remove', { selection: '2', expect: [b] })).error, /changed/);
  assert.deepEqual(images(), [b, c]);
  assert.equal((await run('slides-remove', { selection: '1', expect: [b] })).ok, true);
  assert.deepEqual(images(), [c]);
});

test('remove: a donation slide takes its record with it, so the hourly check cannot bring it back', async () => {
  const [a, b] = fill(2);
  const rec = (file: string, timetableId = 'tt_main') => ({ timetableId, file, appealId: file, title: 'Roof', type: 'donation', url: 'https://x.org/a' });
  store.update((db) => void (db.qrSlides = [rec(a), rec(b), rec(a, 'tt_other')]));
  await run('slides-remove', { text: '1' });
  assert.deepEqual(store.db.qrSlides, [rec(b), rec(a, 'tt_other')]);
});
