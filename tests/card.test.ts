import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dimensions, resolveData, sha256, validatePng } from '../scripts/card/dados.mjs';
import { assertPublicEdition, loadSpectrograms, verifiedJpeg } from '../scripts/card/spectrograms.mjs';
import { shareAsset, shareFilename, shareTitle } from '../scripts/card/share-image.mjs';
import { renderCard, renderPage } from '../scripts/card/template.mjs';

const archive = new URL('../server/assets/cards/', import.meta.url);
const id = 'f9ee5339c785aa4f807a2656';
const edition = new URL(`${id}/`, archive);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', edition), 'utf8'));
const generatedAt = manifest.generatedAt;
const solarAt = manifest.data.solar.observedAt;
const kpAt = manifest.data.geomagnetica.observedAt;
const source = { success: true, available: true, dataSource: 'NOAA SWPC' };
const solar = {
  ...source, currentXRay: { timestamp: solarAt, flareClass: 'C1.1', flux: 1.1e-6, energy: '0.1-0.8nm', satellite: 18 },
  productMetadata: { xray: { state: 'available', kind: 'measurement', timePrecision: 'timestamp', observedAt: solarAt }, wind: { state: 'unavailable' } },
};
const geomagnetica = { ...source, currentKp: 0, timestamp: kpAt, history: [{ time_tag: kpAt, kp: 0 }] };

test('cartão preserva os valores reais aprovados, horários NOAA e hashes dos dois PNGs', () => {
  assert.equal(manifest.id, id);
  assert.equal(manifest.data.solar.value, 'C1.1');
  assert.equal(solarAt, '2026-12-01T17:17:00.000Z');
  assert.equal(manifest.data.geomagnetica.value, 0);
  assert.equal(kpAt, '2026-12-01T12:00:00.000Z');
  assert.deepEqual(manifest.sources.map(({ url }) => url), [
    'https://ressonanciaschumann.com/api/solar', 'https://ressonanciaschumann.com/api/geomagnetic',
  ]);
  for (const [variant, [width, height, file]] of Object.entries(dimensions)) {
    const bytes = readFileSync(new URL(file, edition));
    validatePng(bytes, width, height);
    assert.equal(sha256(bytes), manifest.assets[variant].sha256);
  }
});

test('cartão diferencia observação NOAA, geração, produto parcial e dados antigos', () => {
  const recent = resolveData({ solar, geomagnetica }, generatedAt);
  assert.deepEqual([recent.solar.availability, recent.solar.otherProductsPartial, recent.geomagnetica.availability], ['available', true, 'available']);
  assert.deepEqual([recent.solar.observedAt, recent.geomagnetica.observedAt], [solarAt, kpAt]);
  const partial = resolveData({ solar: { ...solar, productMetadata: { xray: { ...solar.productMetadata.xray, state: 'partial' } } }, geomagnetica }, generatedAt);
  assert.equal(partial.solar.availability, 'partial');
  const stale = resolveData({ solar, geomagnetica }, new Date(Date.parse(generatedAt) + 7 * 3_600_000).toISOString());
  assert.deepEqual([stale.solar.availability, stale.geomagnetica.availability], ['stale', 'stale']);
  assert.deepEqual([stale.solar.observedAt, stale.geomagnetica.observedAt], [solarAt, kpAt]);
});

test('cartão não apresenta valor sem observação comprovada ou com fonte simulada', () => {
  const unavailable = resolveData({
    solar: { ...solar, dataSource: 'SIMULADO' },
    geomagnetica: { ...geomagnetica, history: [], fetchedAt: generatedAt },
  }, generatedAt);
  for (const product of [unavailable.solar, unavailable.geomagnetica]) {
    assert.deepEqual(product, { value: null, observedAt: null, availability: 'unavailable' });
  }
  const missing = resolveData({}, generatedAt);
  for (const format of ['vertical', 'og']) {
    const html = renderCard({ data: missing, generatedAt, css: '', format });
    assert.equal([...html.matchAll(/data-state="unavailable"/g)].length, 2);
    assert.match(html, /Horário observacional indisponível/);
    assert.match(html, /href="https:\/\/sos70\.ru\/"/);
    assert.doesNotMatch(html, /<img\b|data:image|Pico de amplitude|Em validação|Power \d/i);
  }
});

test('cartão compartilhável usa OG público HTTPS e a miniatura vertical da mesma edição', () => {
  const html = renderPage(manifest);
  const canonical = `https://ressonanciaschumann.com/cartao/${id}`;
  assert.ok(html.includes(`property="og:url" content="${canonical}"`));
  assert.ok(html.includes(`property="og:image" content="${canonical}/og.png"`));
  assert.ok(html.includes(`src="/cartao/${id}/card.png"`));
  assert.match(html, /<meta name="robots" content="noindex, follow">/, 'cartão fica fora da busca, mas os links seguem valendo');
  assert.match(html, /Baixar PNG/);
  assert.match(html, /RESSONÂNCIA SCHUMANN/);
  assert.match(html, /Monitoramento Diário da Terra/);
  assert.match(html, /<script defer src="\/cartao\/copy-link\.js"><\/script>/);
  assert.doesNotMatch(html, /<script>|Pico de amplitude|Em validação|\blocalhost\b|https:\/\/sos70\.ru\/provider\.php/i);
});

test('validação do cartão rejeita PNG truncado ou de dimensões erradas', () => {
  const poster = readFileSync(new URL('card.png', edition));
  assert.throws(() => validatePng(poster.subarray(0, 23), 1080, 1350));
  assert.throws(() => validatePng(poster, 1200, 630));
});

test('prévia BGS usa os dois JPEGs originais, data inscrita e crédito, com Tomsk como referência', async () => {
  const spectrograms = await loadSpectrograms(undefined);
  assert.equal(spectrograms.tomsk, null);
  assert.deepEqual(spectrograms.bgs.map(image => image.channel), ['north', 'east']);
  for (const image of spectrograms.bgs) {
    const original = readFileSync(new URL(`../server/assets/bgs/${image.file}`, import.meta.url));
    assert.deepEqual(Buffer.from(image.src.split(',')[1], 'base64'), original);
    assert.equal(sha256(original), image.sha256);
  }
  const html = renderCard({ data: manifest.data, generatedAt, css: '', spectrograms, localPreview: true });
  assert.match(html, /PRÉVIA LOCAL · NÃO REDISTRIBUIR/);
  assert.match(html, /Tomsk · SOS-70[\s\S]*BGS · Norte[\s\S]*BGS · Leste/);
  assert.equal([...html.matchAll(/<time datetime="2026-11-14">14\/11\/2026<\/time>/g)].length, 2);
  assert.match(html, /British Geological Survey © UKRI 2026 · Uso não comercial/);
  assert.equal([...html.matchAll(/<img src=/g)].length, 2);
});

test('JPEG divergente e imagem incompleta são rejeitados na prévia', () => {
  const bgs = readFileSync(new URL('../server/assets/bgs/north-channel1.jpg', import.meta.url));
  const truncated = bgs.subarray(0, -4);
  assert.throws(() => verifiedJpeg(truncated, sha256(bgs)), /divergente/);
  assert.throws(() => verifiedJpeg(truncated, sha256(truncated)), /inválido ou truncado/);
});

test('arquivo público rejeita manifestos de avaliação mesmo se renomeados', () => {
  assert.doesNotThrow(() => assertPublicEdition(manifest));
  assert.throws(() => assertPublicEdition({ ...manifest, localPreview: true }), /avaliação local/);
  assert.throws(() => assertPublicEdition({ ...manifest, spectrograms: { tomsk: {} } }), /Proveniência ou atribuição/);
});

test('edição ilustrada verifica os três originais e os PNGs com o crédito e os períodos na página', () => {
  const latest = JSON.parse(readFileSync(new URL('latest.json', archive), 'utf8')).id;
  assert.notEqual(latest, id);
  const release = new URL(`${latest}/`, archive);
  const snapshot = JSON.parse(readFileSync(new URL('manifest.json', release), 'utf8'));
  assertPublicEdition(snapshot);
  assert.equal(snapshot.spectrograms.tomsk.observedAt, null);
  for (const [variant, [width, height, name]] of Object.entries(dimensions)) {
    const bytes = readFileSync(new URL(name, release));
    validatePng(bytes, width, height);
    assert.equal(snapshot.assets[variant].sha256, sha256(bytes));
  }
  const page = renderPage({ ...snapshot, sharingImages: undefined });
  assert.match(page, /Tomsk · SOS-70[\s\S]*Uso autorizado com atribuição[\s\S]*22 a 24\/11\/2026/);
  assert.match(page, /14\/11\/2026[\s\S]*British Geological Survey © UKRI 2026 · Uso não comercial/);
  assert.match(page, /NOAA\/SWPC/);
  assert.match(page, /og:image:alt[^>]*espectrogramas SOS-70 e BGS/);
  assert.equal([...page.matchAll(/<img\b/g)].length, 1);
  assert.doesNotMatch(page, /data:image|PRÉVIA LOCAL|Pico de Amplitude ELF/i);

  const changed = structuredClone(snapshot);
  changed.spectrograms.tomsk.observedAt = generatedAt;
  assert.throws(() => assertPublicEdition(changed), /Proveniência ou atribuição/);
  const missing = structuredClone(snapshot);
  missing.renderChecks.og.images.pop();
  assert.throws(() => assertPublicEdition(missing));
  delete missing.spectrograms;
  assert.throws(() => assertPublicEdition(missing), /sem proveniência dos espectrogramas/);
});

test('miniatura de compartilhamento altera apenas os metadados e preserva os PNGs aprovados', () => {
  const release = new URL('6c04c036d2b9870e94c3343d/', archive);
  const snapshot = JSON.parse(readFileSync(new URL('manifest.json', release), 'utf8'));
  const image = snapshot.sharingImages.at(-1);
  const file = shareFilename(image.sha256);
  assert.deepEqual(shareAsset(snapshot, readFileSync(new URL(file, release))), image);
  assert.equal(sha256(readFileSync(new URL('card.png', release))), '7c69d878ba1725d89bdb529065e9480dbd387e3fa4bb383a479fd756ed88a8be');
  assert.equal(sha256(readFileSync(new URL('og.png', release))), 'fc611253ab80ee70212363fe6ef14ab8a42a288a79c1cb7ee4bbed06a5bce915');
  const page = renderPage(snapshot);
  const previous = renderPage({ ...snapshot, sharingImages: undefined });
  assert.equal(page.split('<body>')[1], previous.split('<body>')[1]);
  assert.match(page, /<meta property="og:title" content="RESSONÂNCIA SCHUMANN \| 07\/12\/2026">/);
  assert.match(page, /<meta property="og:description" content="Espectrogramas da Terra, atividade solar e geomagnética\. Explore os dados no Observatório SCHUMANN\.">/);
  assert.ok(page.includes(`property="og:image" content="${snapshot.canonical}/${file}"`));
  assert.ok(page.includes(`property="og:url" content="${snapshot.canonical}"`));
  assert.ok(page.includes(`name="twitter:image" content="${snapshot.canonical}/${file}"`));
  assert.match(page, /name="twitter:card" content="summary_large_image"/);
  assert.match(page, /property="og:image:type" content="image\/jpeg"/);
  assert.match(page, /property="og:image:width" content="1200"/);
  assert.match(page, /property="og:image:height" content="630"/);
  assert.equal(shareTitle('2027-01-01T01:00:00Z'), 'RESSONÂNCIA SCHUMANN | 31/12/2026');
});
