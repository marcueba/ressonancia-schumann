import assert from 'node:assert/strict';
import { dimensions, sha256, tomskCredit, tomskSource } from './dados.mjs';

// Editions published before the daily automation: their exact images stay registered here.
const tomskCapture = {
  sha256: 'b6119edb7db372d4e71f02cd06898bf7c8ef2f4bc9e28a6ba72035fdf340a12d',
  capturedAt: '2026-11-24T00:25:31.263Z', observedAt: null, axisLabel: '22 a 24/11/2026',
  sourceUrl: tomskSource, credit: 'Tomsk · SOS-70', authorization: 'site_and_card_with_attribution',
};
const bgsApprovedForCard = [
  ['north', 'a196b588f08ce71a314f89050c0c2df1ceddcf4cc99de2a48babd1fbe0e766f6', 1],
  ['east', '0982eca5554ca49d2aef3a8bc19352c22dc74690e1be880462b2661253d01ebd', 2],
].map(([channel, sha256, number]) => ({
  channel, sha256, observedDate: '2026-11-14', credit: 'British Geological Survey © UKRI 2026',
  originalUrl: `https://geomag.bgs.ac.uk/images/currentSpectrogramCH${number}.jpg`,
}));

export function cardSpectrogramMetadata({ bgs, tomsk }) {
  const { src, ...tomskMetadata } = tomsk ?? {};
  return {
    use: 'noncommercial',
    bgs: bgs.map(({ channel, sha256, observedPeriod, credit, originalUrl }) => ({
      channel, sha256, observedDate: observedPeriod.date, credit, originalUrl,
    })),
    tomsk: tomsk ? tomskMetadata : null,
  };
}

const HOUR = 3_600_000;
/** The newest Tomsk reading may be up to six hours old: the station logo hides F1 for part of the day. */
export const maxReadingAge = 6 * HOUR;
/** BGS publishes each day's spectrogram on the following day. */
export const bgsDayFor = generatedAt => new Date(Date.parse(generatedAt) - 24 * HOUR).toISOString().slice(0, 10);
const modeRanges = { f1: [6.8, 8.9], f2: [12.4, 15.6], f3: [18.2, 22.2] };

/** Three civil days as printed on the SOS-70 axis: "19 a 21/12/2026", "30/11 a 02/12/2026". */
export function axisLabel(firstDay) {
  const [first, last] = [0, 2].map(days => new Date(Date.parse(firstDay) + days * 24 * HOUR).toISOString().slice(0, 10).split('-'));
  const start = first[0] !== last[0] ? `${first[2]}/${first[1]}/${first[0]}` : first[1] !== last[1] ? `${first[2]}/${first[1]}` : first[2];
  return `${start} a ${last[2]}/${last[1]}/${last[0]}`;
}

function assertDaily({ use, bgs, tomsk, ...rest }, generatedAt) {
  assert.deepEqual(rest, {});
  assert.equal(use, 'noncommercial');
  const day = bgsDayFor(generatedAt);
  assert.deepEqual(bgs.map(({ sha256, ...image }) => image), ['north', 'east'].map((channel, index) => ({
    channel, observedDate: day, credit: `British Geological Survey © UKRI ${day.slice(0, 4)}`,
    originalUrl: `https://geomag.bgs.ac.uk/images/currentSpectrogramCH${index + 1}.jpg`,
  })));
  for (const { sha256 } of [...bgs, tomsk]) assert.match(sha256, /^[a-f0-9]{64}$/);
  const { sha256, capturedAt, observedAt, firstDay, frequencies, ...fixed } = tomsk;
  assert.deepEqual(fixed, {
    axisLabel: axisLabel(firstDay), sourceUrl: tomskSource, credit: tomskCredit, authorization: 'site_and_card_with_attribution',
  });
  const [now, reading] = [Date.parse(generatedAt), Date.parse(observedAt)];
  // Tomsk days start at 17:00 UTC of the day before.
  const start = Date.parse(firstDay) - 7 * HOUR;
  assert.ok(reading <= now && now - reading <= maxReadingAge && reading >= start && reading < start + 72 * HOUR);
  assert.ok(Date.parse(capturedAt) <= now);
  assert.ok(Number.isFinite(frequencies.f1));
  assert.deepEqual(Object.keys(frequencies), Object.keys(modeRanges).filter(mode => mode in frequencies));
  for (const [mode, value] of Object.entries(frequencies)) assert.ok(value >= modeRanges[mode][0] && value <= modeRanges[mode][1]);
}

/** Old editions must match the registered images; daily ones must carry the day's date, reading and credits. */
export function assertCardSpectrograms(metadata, generatedAt) {
  try {
    if (metadata?.tomsk?.observedAt) assertDaily(metadata, generatedAt);
    else assert.deepEqual(metadata, { use: 'noncommercial', bgs: bgsApprovedForCard, tomsk: tomskCapture });
  } catch (error) {
    assert.fail(`Proveniência ou atribuição não aprovada para o cartão. Motivo: ${error.message}`);
  }
}

export function assertPublicEdition(snapshot) {
  assert.ok(!Object.hasOwn(snapshot, 'localPreview'), 'Edição de avaliação local incompatível com o arquivo público.');
  assert.equal(snapshot.data?.tomsk?.sourceUrl, tomskSource);
  if (!Object.hasOwn(snapshot, 'spectrograms')) {
    assert.equal(snapshot.data?.tomsk?.presentation, 'source_link', 'Edição ilustrada sem proveniência dos espectrogramas.');
    return;
  }

  assertCardSpectrograms(snapshot.spectrograms, snapshot.generatedAt);
  assert.equal(snapshot.data?.tomsk?.presentation, 'spectrogram');
  const sources = [snapshot.spectrograms.tomsk, ...snapshot.spectrograms.bgs];
  for (const [format, [width, height]] of Object.entries(dimensions)) {
    const report = snapshot.renderChecks?.[format];
    assert.deepEqual(report?.dimensions, [width, height]);
    assert.ok(!report.overflow && !report.unexpectedMedia && !report.outOfBounds.length && !report.overlap.length);
    assert.deepEqual(report.images.map(({ sha256 }) => sha256), sources.map(source => source.sha256));
    for (const [i, image] of report.images.entries()) {
      assert.deepEqual(image.natural, i === 0 ? [1540, 460] : [700, 600]);
      assert.equal(image.valid, true);
    }
  }
}

export function verifiedJpeg(bytes, expectedHash) {
  assert.equal(sha256(bytes), expectedHash, 'JPEG divergente do registro de origem.');
  assert.ok(bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 &&
    bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9, 'JPEG inválido ou truncado.');
  return `data:image/jpeg;base64,${bytes.toString('base64')}`;
}
