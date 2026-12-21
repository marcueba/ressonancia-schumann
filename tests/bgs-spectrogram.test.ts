import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import jpeg from 'jpeg-js';
import { readBgsDate } from '../server/services/bgs-date';
import { decodeJpeg, decodeJpegWhenAvailable } from '../server/services/spectrogram';
import { createBgsSpectrogramService, expectedBgsDate, parseBgsBlocklist } from '../server/services/bgs-spectrogram';
import { evaluateFreshness } from '../server/services/freshness.mjs';
import { BGS_ORIGINAL_URLS } from '../shared/bgs';
import type { BgsChannel } from '../shared/bgs';

// Existing local JPEGs are synthetic source fixtures here; their dates are injected.
const first = Buffer.from(readFileSync(new URL('../public/og-image.jpg', import.meta.url)));
const second = Buffer.from(readFileSync(new URL('../public/og-article-1.jpg', import.meta.url)));
const third = Buffer.from(readFileSync(new URL('../public/og-article-2.jpg', import.meta.url)));
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const MINUTE = 60_000, DAY = 86_400_000;
const NOW = Date.parse('2026-11-06T12:00:00Z');
const jpegResponse = (bytes: Buffer) => new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } });

/** A fake BGS: what each channel serves, and the date drawn on each file. */
function fakeSource(dates: Array<[Buffer, string | null]>, handler: (channel: BgsChannel) => Response | Promise<Response>) {
  const calls: BgsChannel[] = [];
  const byHash = new Map(dates.map(([bytes, date]) => [hash(bytes), date]));
  return {
    calls,
    options: {
      archiveDir: null, blocked: '',
      readDate: (bytes: Buffer) => byHash.get(hash(bytes)) ?? null,
      fetchSource: (async (input: string, init: RequestInit) => {
        assert.equal(init.redirect, 'manual');
        const channel = (Object.keys(BGS_ORIGINAL_URLS) as BgsChannel[]).find(id => BGS_ORIGINAL_URLS[id] === input);
        assert.ok(channel, 'only the two fixed official URLs are requested');
        calls.push(channel);
        return handler(channel);
      }) as typeof fetch,
    },
  };
}

test('the date is read from the pixels of the real images, for the right channel only', () => {
  const manifest = JSON.parse(readFileSync(new URL('../server/assets/bgs/manifest.json', import.meta.url), 'utf8'));
  for (const entry of manifest.images) {
    const image = jpeg.decode(readFileSync(new URL('../server/assets/bgs/' + entry.file, import.meta.url)), { useTArray: true, formatAsRGBA: false });
    const other = entry.channel === 'north' ? 'east' : 'north';
    assert.equal(readBgsDate(image, entry.channel), entry.observedPeriod.date);
    assert.equal(readBgsDate(image, other), null, 'a swapped channel is refused');
    const blank = { ...image, data: Buffer.from(image.data) };
    blank.data.fill(255, 700 * 3 * 50, 700 * 3 * 70);
    assert.equal(readBgsDate(blank, entry.channel), null);
    const smudged = { ...image, data: Buffer.from(image.data) };
    for (let y = 50; y < 68; y++) for (let x = 518; x < 545; x++) smudged.data.fill(120, (y * 700 + x) * 3, (y * 700 + x) * 3 + 3);
    assert.equal(readBgsDate(smudged, entry.channel), null, 'an unclear digit is refused, not guessed');
  }
  const other = jpeg.decode(first, { useTArray: true, formatAsRGBA: false });
  assert.equal(readBgsDate(other, 'north'), null);
});

test('the image of the previous day is expected from 10:15 UTC on', () => {
  assert.equal(expectedBgsDate(Date.parse('2026-12-21T10:14:59Z')), '2026-12-19');
  assert.equal(expectedBgsDate(Date.parse('2026-12-21T10:15:00Z')), '2026-12-20');
  assert.equal(expectedBgsDate(Date.parse('2027-01-01T11:00:00Z')), '2026-12-31');
});

test('a day in the life: retries until the new image arrives, then stops until the next publication', async () => {
  let now = Date.parse('2026-11-06T10:16:00Z');
  const served: Record<BgsChannel, Buffer> = { north: first, east: second };
  const source = fakeSource([[first, '2026-11-04'], [second, '2026-11-05'], [third, '2026-11-05']], channel => jpegResponse(served[channel]));
  const service = createBgsSpectrogramService({ ...source.options, now: () => now });
  const freshness = async () => {
    const meta = await service.getMetadata({ wait: true });
    return evaluateFreshness({ historyLatest: null, tomskUpdated: null, bgsDates: Object.values(meta.channels).map(c => c.observedPeriod?.date) }, now).fontes.bgs;
  };

  let meta = await service.getMetadata();
  assert.deepEqual(source.calls, ['north', 'east']);
  assert.equal(meta.channels.north.observedPeriod?.date, '2026-11-04', 'yesterday is not out yet: the last good image shows its own date');
  assert.equal(meta.channels.north.error, 'not_published_yet');
  assert.equal(meta.channels.east.observedPeriod?.date, '2026-11-05');
  assert.equal(meta.channels.east.credit, 'British Geological Survey © UKRI 2026');

  now += 19 * MINUTE;
  await service.getMetadata({ wait: true });
  assert.equal(source.calls.length, 2, 'no retry before 20 minutes');
  now = Date.parse('2026-11-06T11:05:00Z');
  assert.equal(await freshness(), 'atrasado');
  assert.deepEqual(source.calls, ['north', 'east', 'north'], 'only the missing channel is asked again');

  served.north = third; now += 21 * MINUTE;
  assert.equal(await freshness(), 'ok', '/healthz stops reporting BGS once the image arrives');
  meta = await service.getMetadata();
  assert.equal(meta.channels.north.observedPeriod?.date, '2026-11-05');
  assert.equal(meta.channels.north.error, null);
  assert.deepEqual(await service.getImage('north', hash(third)), third);
  assert.deepEqual(await service.getImage('north', hash(first)), first, 'open pages can still load the previous image');

  const total = source.calls.length;
  for (const later of ['2026-11-06T18:00:00Z', '2026-11-07T10:14:00Z']) {
    now = Date.parse(later);
    await service.getMetadata({ wait: true });
    assert.equal(source.calls.length, total, 'nothing is requested until the next publication');
  }
  now = Date.parse('2026-11-07T10:15:00Z');
  await service.getMetadata({ wait: true });
  assert.equal(source.calls.length, total + 2);
});

test('late in the day the retries become hourly', async () => {
  let now = Date.parse('2026-11-06T15:00:00Z');
  const source = fakeSource([], () => new Response(null, { status: 503 }));
  const service = createBgsSpectrogramService({ ...source.options, now: () => now });
  const meta = await service.getMetadata();
  assert.equal(meta.channels.north.nextCheckAt, new Date(now + 60 * MINUTE).toISOString());
  now += 30 * MINUTE;
  await service.getMetadata({ wait: true });
  assert.equal(source.calls.length, 2);
});

test('any failure keeps the last good image, its date and its credit', async () => {
  const frameOffset = first.indexOf(Buffer.from([0xff, 0xc0]));
  const oversized = Buffer.from(first); oversized.writeUInt16BE(8193, frameOffset + 7);
  const failures: Array<[string, () => Response | Promise<Response>]> = [
    ['upstream_http_error', () => new Response(null, { status: 503 })],
    ['upstream_redirect', () => new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1/private' } })],
    ['upstream_transport_error', () => { throw new TypeError('isolated'); }],
    ['invalid_image', () => new Response('<html>blocked</html>', { headers: { 'Content-Type': 'text/html' } })],
    ['invalid_image', () => new Response('<html>blocked</html>', { headers: { 'Content-Type': 'image/jpeg' } })],
    ['invalid_image', () => jpegResponse(first.subarray(0, first.length - 2000))],
    ['image_dimensions_exceeded', () => jpegResponse(oversized)],
    ['image_too_large', () => new Response(first, { headers: { 'Content-Type': 'image/jpeg', 'Content-Length': '9999999' } })],
    ['image_date_unreadable', () => jpegResponse(third)],
  ];
  for (const [error, fail] of failures) {
    let now = NOW, failing = false;
    const source = fakeSource([[first, '2026-11-05'], [second, '2026-11-05'], [third, null]], channel => failing && channel === 'north' ? fail() : jpegResponse(channel === 'north' ? first : second));
    const service = createBgsSpectrogramService({ ...source.options, now: () => now });
    const good = await service.getMetadata();
    failing = true; now += DAY;
    const meta = await service.getMetadata({ wait: true });
    assert.equal(meta.channels.north.error, error);
    for (const key of ['available', 'imageUrl', 'sha256', 'fetchedAt', 'credit', 'observedPeriod'] as const) {
      assert.deepEqual(meta.channels.north[key], good.channels.north[key], `${error}: ${key}`);
    }
    assert.deepEqual(await service.getImage('north', hash(first)), first);
    assert.equal(meta.channels.east.available, true);
  }
});

test('dates of today, of the future or older than the current image never replace it', async () => {
  for (const [date, error] of [['2026-11-07', 'image_date_invalid'], ['2027-11-06', 'image_date_invalid'], ['2026-11-05', 'not_published_yet'], ['2025-11-06', 'not_published_yet']]) {
    let now = NOW, next = false;
    const source = fakeSource([[first, '2026-11-05'], [second, '2026-11-05'], [third, date]], channel => jpegResponse(channel === 'east' ? second : next ? third : first));
    const service = createBgsSpectrogramService({ ...source.options, now: () => now });
    await service.getMetadata();
    next = true; now += DAY;
    const meta = await service.getMetadata({ wait: true });
    assert.equal(meta.channels.north.error, error);
    assert.equal(meta.channels.north.sha256, hash(first));
  }
});

test('one image can be blocked by date, channel and date, or SHA-256; the previous one stays', async () => {
  for (const [blocked, north, east] of [
    ['2026-11-06', true, true], ['norte:2026-11-06', true, false], ['leste:2026-11-06, 2020-01-01', false, true], [hash(third).toUpperCase(), true, true], ['', false, false],
  ] as const) {
    let now = NOW, next = false;
    const source = fakeSource([[first, '2026-11-05'], [third, '2026-11-06']], () => jpegResponse(next ? third : first));
    const service = createBgsSpectrogramService({ ...source.options, blocked, now: () => now });
    await service.getMetadata();
    next = true; now += DAY;
    const meta = await service.getMetadata({ wait: true });
    assert.equal(meta.channels.north.observedPeriod?.date, north ? '2026-11-05' : '2026-11-06', blocked);
    assert.equal(meta.channels.east.observedPeriod?.date, east ? '2026-11-05' : '2026-11-06', blocked);
    assert.equal(meta.channels.north.error, north ? 'image_blocked' : null);
  }
  assert.equal(parseBgsBlocklist(undefined)('north', '2026-11-06', 'a'), false);
});

test('visitors never wait while an image exists, and concurrent visits share one refresh', async () => {
  let now = NOW, release!: () => void, slow = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const source = fakeSource([[first, '2026-11-05'], [third, '2026-11-06']], async () => { if (slow) { await gate; return jpegResponse(third); } return jpegResponse(first); });
  const service = createBgsSpectrogramService({ ...source.options, now: () => now });
  await Promise.all(Array.from({ length: 6 }, () => service.getMetadata()));
  assert.equal(source.calls.length, 2);
  slow = true; now += DAY;
  const during = await Promise.all(Array.from({ length: 6 }, () => service.getMetadata()));
  assert.ok(during.every(meta => meta.channels.north.observedPeriod?.date === '2026-11-05'), 'the current image is answered at once');
  release();
  assert.equal((await service.getMetadata({ wait: true })).channels.north.observedPeriod?.date, '2026-11-06');
  assert.equal(source.calls.length, 4);
});

test('image addresses accept only a channel and a known hash; two versions are kept per channel', async () => {
  let now = NOW, current = first;
  const source = fakeSource([[first, '2026-11-05'], [second, '2026-11-06'], [third, '2026-11-07']], () => jpegResponse(current));
  const service = createBgsSpectrogramService({ ...source.options, now: () => now });
  await service.getMetadata();
  assert.equal(await service.getImage('http://127.0.0.1', hash(first)), null);
  assert.equal(await service.getImage('north', '../secret'), null);
  current = second; now += DAY; await service.getMetadata({ wait: true });
  current = third; now += DAY; await service.getMetadata({ wait: true });
  assert.equal(await service.getImage('north', hash(first)), null);
  assert.deepEqual(await service.getImage('north', hash(second)), second);
  assert.deepEqual(await service.getImage('north', hash(third)), third);
});

test('the credit year follows the image date across the new year', async () => {
  const source = fakeSource([[first, '2026-12-31']], () => jpegResponse(first));
  const meta = await createBgsSpectrogramService({ ...source.options, now: () => Date.parse('2027-01-01T12:00:00Z') }).getMetadata();
  assert.equal(meta.channels.north.credit, 'British Geological Survey © UKRI 2026');
});

test('total header/body deadlines are controlled', async () => {
  for (const stalledBody of [false, true]) {
    let cancelled = 0;
    const source = fakeSource([], () => stalledBody
      ? new Response(new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array([0xff])); }, cancel() { cancelled++; } }), { headers: { 'Content-Type': 'image/jpeg' } })
      : new Promise(() => {}));
    const service = createBgsSpectrogramService({ ...source.options, now: () => NOW, limits: { timeoutMs: 20, imageMaxBytes: 5 * 1024 * 1024 } });
    const meta = await service.getMetadata();
    assert.equal(meta.channels.north.error, 'upstream_timeout');
    assert.equal(meta.channels.north.cacheState, 'unavailable');
    assert.equal(meta.channels.north.imageUrl, null);
    if (stalledBody) assert.equal(cancelled, 2);
  }
});

test('BGS waits for a busy Tomsk decoder without refetching and both channels still validate', async () => {
  const activeDecoder = decodeJpeg(first, new AbortController().signal);
  const source = fakeSource([[first, '2026-11-05'], [second, '2026-11-05']], channel => jpegResponse(channel === 'north' ? first : second));
  const service = createBgsSpectrogramService({ ...source.options, now: () => NOW });
  const [, meta] = await Promise.all([activeDecoder, service.getMetadata()]);
  assert.equal(meta.channels.north.available, true);
  assert.equal(meta.channels.east.available, true);
  assert.equal(source.calls.length, 2, 'wait must not refetch headers or body');
});

test('a queued validation aborts within the same deadline and releases its waiting slot', async () => {
  const activeDecoder = decodeJpeg(first, new AbortController().signal);
  const controllers = Array.from({ length: 8 }, () => new AbortController());
  const waiting = controllers.map(controller => decodeJpegWhenAvailable(second, controller.signal));
  const overflow = decodeJpegWhenAvailable(second, new AbortController().signal);
  await assert.rejects(overflow, { code: 'decoder_busy', status: 503 });
  for (const controller of controllers) controller.abort();
  for (const result of await Promise.allSettled(waiting)) {
    assert.equal(result.status, 'rejected');
    assert.equal((result as PromiseRejectedResult).reason.code, 'image_validation_timeout');
  }
  await activeDecoder;
  await decodeJpegWhenAvailable(second, new AbortController().signal);
});
