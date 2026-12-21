import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { readSpectrogramFirstDay } from '../../server/services/tomsk-frequencies.ts';
import { dailyOrigins, domain, sha256, tomskCredit, tomskSource } from './dados.mjs';
import { axisLabel, bgsDayFor, maxReadingAge, verifiedJpeg } from './spectrograms.mjs';

/** The day's material has not arrived yet: try again later, nothing is wrong. */
export class NotReady extends Error {
  constructor(source, code) { super(code); this.source = source; this.code = code; }
}

/** Images and readings of the day, from a folder filled by coletar.mjs. */
export async function loadSpectrograms(directory, generatedAt) {
  const receipts = JSON.parse(await readFile(join(directory, 'coleta.json'), 'utf8'));
  const load = async (file, url, source, code) => {
    const entry = receipts.find(receipt => receipt.file === file && receipt.url === url);
    if (entry?.status !== 200) throw new NotReady(source, code);
    const bytes = await readFile(join(directory, file));
    assert.equal(sha256(bytes), entry.sha256, `Integridade divergente: ${file}`);
    return { bytes, entry };
  };

  const day = bgsDayFor(generatedAt);
  const { channels } = JSON.parse((await load('bgs.json', dailyOrigins['bgs.json'], 'bgs', 'bgs_unavailable')).bytes);
  const bgs = [];
  for (const channel of ['north', 'east']) {
    const image = channels[channel];
    if (!image?.available || image.observedPeriod?.date !== day) throw new NotReady('bgs', 'image_of_day_missing');
    const { bytes } = await load(`bgs-${channel}.jpg`, `https://${domain}${image.imageUrl}`, 'bgs', 'bgs_unavailable');
    const { sha256, observedPeriod, credit, originalUrl } = image;
    bgs.push({ channel, sha256, observedPeriod, credit, originalUrl, src: verifiedJpeg(bytes, sha256) });
  }

  const reading = JSON.parse((await load('atual.json', dailyOrigins['atual.json'], 'tomsk', 'tomsk_unavailable')).bytes);
  const age = Date.parse(generatedAt) - Date.parse(reading.timestamp);
  if (!reading.available || reading.is_demo || reading.source !== tomskCredit || !Number.isFinite(reading.fundamental?.frequency) ||
      !(age >= 0 && age <= maxReadingAge)) throw new NotReady('tomsk', 'reading_of_day_missing');
  const { bytes, entry } = await load('tomsk.jpg', dailyOrigins['tomsk.jpg'], 'tomsk', 'tomsk_unavailable');
  const src = verifiedJpeg(bytes, entry.sha256);
  let firstDay;
  try {
    firstDay = readSpectrogramFirstDay(jpeg.decode(bytes, { useTArray: true, formatAsRGBA: false, maxResolutionInMP: 1 }));
  } catch {
    throw new NotReady('tomsk', 'spectrogram_date_unreadable');
  }
  // A spectrogram left over from other days does not illustrate today's reading.
  const start = Date.parse(firstDay) - 7 * 3_600_000, reads = Date.parse(reading.timestamp);
  if (reads < start || reads >= start + 72 * 3_600_000) throw new NotReady('tomsk', 'spectrogram_of_day_missing');
  const frequencies = Object.fromEntries([['f1', reading.fundamental], ['f2', reading.mode2], ['f3', reading.mode3]]
    .filter(([, mode]) => Number.isFinite(mode?.frequency)).map(([name, mode]) => [name, mode.frequency]));
  return { bgs, tomsk: {
    sha256: entry.sha256, capturedAt: entry.fetchedAt, observedAt: reading.timestamp, firstDay, axisLabel: axisLabel(firstDay),
    frequencies, sourceUrl: tomskSource, credit: tomskCredit, authorization: 'site_and_card_with_attribution', src,
  } };
}
