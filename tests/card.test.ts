import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dimensions, resolveData, sha256, validatePng } from '../scripts/card/dados.mjs';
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
