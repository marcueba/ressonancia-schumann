import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dimensions, sha256, tomskSource } from './dados.mjs';

const bgsArchive = new URL('../../server/assets/bgs/', import.meta.url);
const tomskCapture = {
  sha256: 'b6119edb7db372d4e71f02cd06898bf7c8ef2f4bc9e28a6ba72035fdf340a12d',
  capturedAt: '2026-11-24T00:25:31.263Z', observedAt: null, axisLabel: '22 a 24/11/2026',
  sourceUrl: tomskSource, credit: 'Tomsk · SOS-70', authorization: 'site_and_card_with_attribution',
};
const captureUrl = 'https://ressonanciaschumann.com/api/spectrogram/tomsk';

// Keep approvals for archived card editions independent of updates to the site's BGS archive.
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

export function assertCardSpectrograms(metadata) {
  assert.deepEqual(metadata, {
    use: 'noncommercial', bgs: bgsApprovedForCard, tomsk: tomskCapture,
  }, 'Proveniência ou atribuição não aprovada para o cartão.');
}

export function assertPublicEdition(snapshot) {
  assert.ok(!Object.hasOwn(snapshot, 'localPreview'), 'Edição de avaliação local incompatível com o arquivo público.');
  assert.equal(snapshot.data?.tomsk?.sourceUrl, tomskSource);
  if (!Object.hasOwn(snapshot, 'spectrograms')) {
    assert.equal(snapshot.data?.tomsk?.presentation, 'source_link', 'Edição ilustrada sem proveniência dos espectrogramas.');
    return;
  }

  assertCardSpectrograms(snapshot.spectrograms);
  assert.equal(snapshot.data?.tomsk?.presentation, 'spectrogram');
  const sources = [tomskCapture, ...bgsApprovedForCard];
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

export async function loadSpectrograms(tomskDirectory) {
  const catalog = JSON.parse(await readFile(new URL('manifest.json', bgsArchive), 'utf8'));
  const bgs = await Promise.all(['north', 'east'].map(async channel => {
    const image = catalog.images.find(entry => entry.channel === channel);
    assert.equal(image?.observedPeriod?.basis, 'image_verified_by_sha256');
    const bytes = await readFile(new URL(image.file, bgsArchive));
    return { ...image, src: verifiedJpeg(bytes, image.sha256) };
  }));
  if (!tomskDirectory) return { bgs, tomsk: null };

  const receipts = JSON.parse(await readFile(join(tomskDirectory, 'coleta.json'), 'utf8'));
  const entry = receipts.find(receipt => receipt.file === 'tomsk.jpg' && receipt.sha256 === tomskCapture.sha256);
  assert.ok(entry && entry.status === 200 && entry.contentType === 'image/jpeg' &&
    entry.url === captureUrl && entry.fetchedAt === tomskCapture.capturedAt, 'Captura Tomsk sem proveniência conhecida.');
  const bytes = await readFile(join(tomskDirectory, entry.file));
  assert.equal(bytes.length, entry.size);
  return { bgs, tomsk: { ...tomskCapture, src: verifiedJpeg(bytes, tomskCapture.sha256) } };
}
