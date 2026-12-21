import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import path from 'node:path';
import jpeg from 'jpeg-js';
import { BGS_SOURCE_PAGE_URL, BGS_ORIGINAL_URLS, BGS_STATION_ID, isBgsChannel } from '../../shared/bgs';
import type { BgsChannel, BgsObservedPeriod, BgsSpectrogramsMetadata } from '../../shared/bgs';
import { readBgsDate } from './bgs-date';
import { decodeJpegWhenAvailable, SpectrogramError } from './spectrogram';

const CHANNELS: BgsChannel[] = ['north', 'east'];
const DAY_MS = 24 * 60 * 60 * 1000;
/** BGS publishes the previous day at about 10:15 UTC. */
const PUBLICATION_MS = (10 * 60 + 15) * 60_000;
/** While the day's image is missing: every 20 minutes at first, hourly after 14:00 UTC. */
const RETRY_MS = 20 * 60_000, LATE_RETRY_MS = 60 * 60_000, LATE_AFTER_MS = 14 * 60 * 60_000;
const ARCHIVE_FILES = { north: 'north-channel1.jpg', east: 'east-channel2.jpg' } as const;

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Newest observation day the source should already have published. */
export function expectedBgsDate(now: number): string {
  return isoDay(now - DAY_MS - (now % DAY_MS < PUBLICATION_MS ? DAY_MS : 0));
}

/**
 * Manual block, for the site owner: comma-separated entries, each one a date
 * (both channels), "norte:2026-12-20" / "leste:2026-12-20", or an image SHA-256.
 */
export function parseBgsBlocklist(value: string | undefined) {
  const entries = new Set((value ?? '').toLowerCase().split(/[\s,;]+/).filter(Boolean));
  return (channel: BgsChannel, date: string, sha256: string) =>
    entries.has(date) || entries.has(sha256) || entries.has(`${channel === 'north' ? 'norte' : 'leste'}:${date}`) || entries.has(`${channel}:${date}`);
}

/** The date comes only from the title drawn in the image, never from the URL, headers or clock. */
function readPrintedDate(bytes: Buffer, channel: BgsChannel): string | null {
  return readBgsDate(jpeg.decode(bytes, { useTArray: true, formatAsRGBA: false }), channel);
}
function periodOf(date: string): BgsObservedPeriod {
  return { label: `${date.split('-').reverse().join('/')} (data inscrita na imagem)`, date, year: Number(date.slice(0, 4)), basis: 'date_read_from_image' };
}

class BgsError extends Error { constructor(public code: string) { super(code); } }
const errorCode = (error: unknown) => error instanceof BgsError || error instanceof SpectrogramError ? error.code : 'bgs_unavailable';

function isValidPeriod(value: unknown): value is BgsObservedPeriod {
  if (!value || typeof value !== 'object') return false;
  const period = value as BgsObservedPeriod;
  const time = typeof period.date === 'string' ? Date.parse(period.date + 'T00:00:00Z') : NaN;
  return typeof period.date === 'string' && period.basis === 'date_read_from_image' && typeof period.label === 'string' && Boolean(period.label.trim()) &&
    /^\d{4}-\d{2}-\d{2}$/.test(period.date) && period.year === Number(period.date.slice(0, 4)) &&
    Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === period.date &&
    (period.note === undefined || typeof period.note === 'string');
}

async function readBoundedArchive(file: string, maxBytes: number): Promise<Buffer> {
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    if (size <= 0 || size > maxBytes) throw new BgsError('archive_invalid');
    const bytes = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      const read = await handle.read(bytes, offset, size - offset, offset);
      if (!read.bytesRead) throw new BgsError('archive_invalid');
      offset += read.bytesRead;
    }
    return bytes;
  } finally { await handle.close(); }
}

async function fetchJpeg(url: string, fetchSource: typeof fetch, timeoutMs: number, maxBytes: number): Promise<Buffer> {
  const controller = new AbortController();
  let decoding = false;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let complete = false;
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => { reject(new BgsError(decoding ? 'image_validation_timeout' : 'upstream_timeout')); controller.abort(); }, timeoutMs);
  });
  try {
    const response = await Promise.race([fetchSource(url, {
      redirect: 'manual', signal: controller.signal,
      headers: { Accept: 'image/jpeg', 'User-Agent': 'SchumannObservatory/1.0 (+https://ressonanciaschumann.com)' },
    }), deadline]);
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw new BgsError(response.status >= 300 && response.status < 400 ? 'upstream_redirect' : 'upstream_http_error');
    }
    const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (mime !== 'image/jpeg') {
      void response.body?.cancel().catch(() => {});
      throw new BgsError('invalid_image');
    }
    if (Number(response.headers.get('content-length')) > maxBytes) {
      void response.body?.cancel().catch(() => {});
      throw new BgsError('image_too_large');
    }
    if (!response.body) throw new BgsError('invalid_image');
    reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let bytes = 0;
    while (true) {
      const chunk = await Promise.race([reader.read(), deadline]);
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) throw new BgsError('image_too_large');
      chunks.push(Buffer.from(chunk.value));
    }
    complete = true;
    const buffer = Buffer.concat(chunks, bytes);
    decoding = true;
    await Promise.race([decodeJpegWhenAvailable(buffer, controller.signal), deadline]);
    return buffer;
  } catch (error) {
    if (error instanceof BgsError || error instanceof SpectrogramError) throw error;
    throw new BgsError('upstream_transport_error');
  } finally {
    clearTimeout(timer!);
    controller.abort();
    if (!complete) void reader?.cancel().catch(() => {});
  }
}

interface CachedImage { bytes: Buffer; sha256: string; fetchedAt: string | null; period: BgsObservedPeriod; origin: 'archive' | 'remote' }
export interface BgsSpectrogramServiceOptions {
  fetchSource?: typeof fetch;
  checkOrigin?: boolean;
  now?: () => number;
  /** Defaults to the BGS_IMAGENS_BLOQUEADAS environment variable. */
  blocked?: string;
  readDate?: (bytes: Buffer, channel: BgsChannel) => string | null; // Internal test dependency.
  archiveDir?: string | null; // Internal test dependency, never a request parameter.
  limits?: { timeoutMs: number; imageMaxBytes: number };
}

/**
 * Keeps the newest valid image of each channel in memory. A visit or the health
 * check starts a refresh once the day's image is due; until it arrives (or if
 * anything fails) the last good image stays, with its own date.
 */
export function createBgsSpectrogramService(options: BgsSpectrogramServiceOptions = {}) {
  const fetchSource = options.fetchSource ?? fetch;
  const now = options.now ?? Date.now;
  const isBlocked = parseBgsBlocklist(options.blocked ?? process.env.BGS_IMAGENS_BLOQUEADAS);
  const readDate = options.readDate ?? readPrintedDate;
  const limits = options.limits ?? { timeoutMs: 8000, imageMaxBytes: 5 * 1024 * 1024 };
  const archiveDir = options.archiveDir === undefined
    ? path.join(process.cwd(), process.env.NODE_ENV === 'production' ? 'dist/bgs-archive' : 'server/assets/bgs')
    : options.archiveDir;
  const archived: Partial<Record<BgsChannel, CachedImage>> = {};
  const images: Partial<Record<BgsChannel, CachedImage>> = {};
  const previous: Partial<Record<BgsChannel, CachedImage>> = {};
  const errors: Record<BgsChannel, string | null> = { north: null, east: null };
  let checkedAt = 0;
  let nextCheckAt = 0;
  let pending: Promise<void> | null = null;
  let archiveInit: Promise<void> | null = null;

  async function loadArchive() {
    if (!archiveDir) return;
    let entries: unknown[];
    try {
      const manifest = JSON.parse((await readBoundedArchive(path.join(archiveDir, 'manifest.json'), 64 * 1024)).toString('utf8'));
      if (manifest.version !== 1 || manifest.sourcePageUrl !== BGS_SOURCE_PAGE_URL || !Array.isArray(manifest.images) || manifest.images.length > CHANNELS.length) {
        throw new BgsError('archive_invalid');
      }
      entries = manifest.images;
    } catch { for (const channel of CHANNELS) errors[channel] = 'archive_invalid'; return; }
    for (const channel of CHANNELS) {
      try {
        const matches = entries.filter(entry => entry && typeof entry === 'object' && (entry as { channel?: unknown }).channel === channel);
        if (matches.length !== 1) throw new BgsError('archive_invalid');
        const entry = matches[0] as Record<string, unknown>;
        const period = entry.observedPeriod;
        if (entry.file !== ARCHIVE_FILES[channel] || entry.originalUrl !== BGS_ORIGINAL_URLS[channel] ||
            typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256) || !isValidPeriod(period) ||
            entry.year !== period.year || entry.credit !== `British Geological Survey © UKRI ${period.year}`) {
          throw new BgsError('archive_invalid');
        }
        const bytes = await readBoundedArchive(path.join(archiveDir, ARCHIVE_FILES[channel]), limits.imageMaxBytes);
        if (createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw new BgsError('archive_invalid');
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), limits.timeoutMs);
        try { await decodeJpegWhenAvailable(bytes, controller.signal); }
        finally { clearTimeout(timer); }
        if (readDate(bytes, channel) !== period.date) throw new BgsError('archive_invalid');
        if (isBlocked(channel, period.date, entry.sha256)) throw new BgsError('image_blocked');
        const image: CachedImage = { bytes, sha256: entry.sha256, fetchedAt: null, period: { ...period }, origin: 'archive' };
        archived[channel] = image;
        images[channel] = image;
        errors[channel] = null;
      } catch (error) { errors[channel] = error instanceof BgsError ? error.code : 'archive_invalid'; }
    }
  }
  function initializeArchive() { return archiveInit ??= loadArchive(); }

  const upToDate = () => CHANNELS.every(channel => (images[channel]?.period.date ?? '') >= expectedBgsDate(now()));

  async function refresh() {
    checkedAt = now();
    const today = isoDay(checkedAt);
    // Sequential on purpose: one bounded decoder is shared by the whole process.
    for (const channel of CHANNELS) {
      const current = images[channel];
      if (current && current.period.date >= expectedBgsDate(checkedAt)) { errors[channel] = null; continue; }
      try {
        const bytes = await fetchJpeg(BGS_ORIGINAL_URLS[channel], fetchSource, limits.timeoutMs, limits.imageMaxBytes);
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        const date = readDate(bytes, channel);
        if (!date) throw new BgsError('image_date_unreadable');
        // A day is complete only after it ends, so today's or a future date is a misread or a source error.
        if (date >= today) throw new BgsError('image_date_invalid');
        if (isBlocked(channel, date, sha256)) throw new BgsError('image_blocked');
        if (current && date <= current.period.date) throw new BgsError('not_published_yet');
        previous[channel] = current;
        images[channel] = { bytes, sha256, fetchedAt: new Date(now()).toISOString(), period: periodOf(date), origin: 'remote' };
        errors[channel] = date >= expectedBgsDate(checkedAt) ? null : 'not_published_yet';
      } catch (error) { errors[channel] = errorCode(error); }
    }
    nextCheckAt = upToDate() ? 0 : now() + (now() % DAY_MS >= LATE_AFTER_MS ? LATE_RETRY_MS : RETRY_MS);
  }

  return {
    /** Visitors never wait for the source while an image exists; the health check passes wait. */
    async getMetadata({ wait = false } = {}): Promise<BgsSpectrogramsMetadata> {
      await initializeArchive();
      let refreshed = false;
      if (options.checkOrigin !== false && !upToDate() && now() >= nextCheckAt) {
        pending ??= refresh().finally(() => { pending = null; });
      }
      if (pending && (wait || CHANNELS.some(channel => !images[channel]))) {
        await pending;
        refreshed = true;
      }
      const channelMetadata = (channel: BgsChannel) => {
        const image = images[channel];
        return {
          channel, available: Boolean(image),
          imageUrl: image ? `/api/bgs/spectrograms/${channel}/${image.sha256}.jpg` : null,
          originalUrl: BGS_ORIGINAL_URLS[channel], sha256: image?.sha256 ?? null,
          imageOrigin: image?.origin ?? null, fetchedAt: image?.fetchedAt ?? null,
          checkedAt: checkedAt ? new Date(checkedAt).toISOString() : null,
          nextCheckAt: nextCheckAt ? new Date(nextCheckAt).toISOString() : null,
          cacheState: !image ? 'unavailable' as const : errors[channel] ? 'stale' as const : refreshed ? 'fresh' as const : 'cached' as const,
          observedPeriod: image?.period ?? null, credit: image ? `British Geological Survey © UKRI ${image.period.year}` : null,
          error: errors[channel],
        };
      };
      return { stationId: BGS_STATION_ID, sourcePageUrl: BGS_SOURCE_PAGE_URL, channels: { north: channelMetadata('north'), east: channelMetadata('east') } };
    },
    async getImage(channel: unknown, sha256: unknown): Promise<Buffer | null> {
      if (!isBgsChannel(channel) || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) return null;
      await initializeArchive();
      const image = [images[channel], previous[channel], archived[channel]].find(candidate => candidate?.sha256 === sha256);
      return image?.bytes ?? null;
    },
  };
}
