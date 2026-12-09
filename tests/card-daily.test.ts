import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { origins, sha256 } from '../scripts/card/dados.mjs';
import { inspectNoaaSamples } from '../scripts/card/daily-inputs.mjs';

const asOf = '2026-12-08T01:53:06.000Z';
const xrayAt = '2026-12-08T01:50:00.000Z';
const kpAt = '2026-12-07T21:00:00.000Z';
const noaa = { success: true, available: true, dataSource: 'NOAA SWPC' };
const solar = {
  ...noaa,
  currentXRay: { timestamp: xrayAt, flareClass: 'B5.1', flux: 5.1e-7, energy: '0.1-0.8nm', satellite: 18 },
  productMetadata: { xray: { state: 'available', kind: 'measurement', timePrecision: 'timestamp', observedAt: xrayAt }, wind: { state: 'unavailable' } },
};
const geomagnetica = { ...noaa, timestamp: kpAt, currentKp: 1.67, history: [{ time_tag: kpAt, kp: 1.67 }] };
const json = (value: unknown) => Buffer.from(JSON.stringify(value));

type SampleFile = 'solar.json' | 'geomagnetica.json';
type Receipt = {
  file: SampleFile;
  url: string;
  status: number | null;
  contentType: string;
  fetchedAt: string;
  size: number;
  sha256: string;
  error?: string;
};

async function writeSamples(t: TestContext, {
  samples = { 'solar.json': json(solar), 'geomagnetica.json': json(geomagnetica) },
  editReceipts = (_receipts: Receipt[]) => {},
}: { samples?: Record<SampleFile, Buffer>; editReceipts?: (receipts: Receipt[]) => void } = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'schumann-card-inputs-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const files: SampleFile[] = ['solar.json', 'geomagnetica.json'];
  const receipts = await Promise.all(files.map(async (file): Promise<Receipt> => {
    const bytes = samples[file];
    await writeFile(join(folder, file), bytes);
    return {
      file, url: origins[file], status: 200, contentType: 'application/json; charset=utf-8',
      fetchedAt: '2026-12-08T01:53:05.000Z', size: bytes.length, sha256: sha256(bytes),
    };
  }));
  editReceipts(receipts);
  await writeFile(join(folder, 'coleta.json'), json(receipts));
  return folder;
}

test('NOAA registra observações válidas e mantém suas identidades quando envelhecem ou são consultadas de novo', async t => {
  const folder = await writeSamples(t);
  const recent = await inspectNoaaSamples(folder, asOf);
  assert.deepEqual([recent.data.solar.value, recent.data.geomagnetica.value], ['B5.1', 1.67]);
  assert.deepEqual([recent.sources.solar.observedAt, recent.sources.geomagnetica.observedAt], [xrayAt, kpAt]);
  assert.notEqual(recent.sources.solar.fetchedAt, xrayAt);
  assert.equal(recent.sources.solar.state, 'available');
  assert.ok(recent.issues.some(issue => issue.source === 'solar' && issue.code === 'partial_observation' && !issue.blocking));
  assert.ok(Object.values(recent.observationHashes).every(hash => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash)));

  const another = await writeSamples(t, { editReceipts: receipts => {
    for (const receipt of receipts) receipt.fetchedAt = '2026-12-08T02:30:00.000Z';
  } });
  const stale = await inspectNoaaSamples(another, '2026-12-08T08:00:00.000Z');
  assert.deepEqual([stale.sources.solar.state, stale.sources.geomagnetica.state], ['stale', 'stale']);
  assert.deepEqual(stale.observationHashes, recent.observationHashes);
  assert.equal(stale.issues.filter(issue => issue.code === 'stale_observation' && !issue.blocking).length, 2);
  assert.notEqual(stale.sources.solar.fetchedAt, recent.sources.solar.fetchedAt);
});

test('NOAA bloqueia recibos futuros, duplicados e de URL divergente', async t => {
  const futureAndWrong = await writeSamples(t, { editReceipts: ([xray, kp]) => {
    xray.fetchedAt = '2026-12-08T01:53:07.000Z';
    kp.url = 'https://example.invalid/geomagnetic';
  } });
  const rejected = await inspectNoaaSamples(futureAndWrong, asOf);
  assert.deepEqual(rejected.issues, [
    { source: 'solar', code: 'future_receipt', blocking: true },
    { source: 'geomagnetica', code: 'invalid_source_url', blocking: true },
  ]);
  assert.deepEqual(rejected.observationHashes, { solar: null, geomagnetica: null });
  assert.equal(rejected.sources.geomagnetica.url, origins['geomagnetica.json']);

  const duplicate = await writeSamples(t, { editReceipts: receipts => { receipts.push({ ...receipts[0] }); } });
  const duplicateResult = await inspectNoaaSamples(duplicate, asOf);
  assert.deepEqual(duplicateResult.issues, [{ source: 'solar', code: 'duplicate_receipt', blocking: true }]);
  assert.equal(duplicateResult.sources.solar.state, 'invalid');
  assert.equal(duplicateResult.data.geomagnetica.value, 1.67);
});

test('NOAA bloqueia SHA divergente, JSON inválido e conteúdo não JSON', async t => {
  const corrupt = await writeSamples(t, {
    samples: { 'solar.json': json(solar), 'geomagnetica.json': Buffer.from('{invalid') },
    editReceipts: ([xray]) => { xray.sha256 = 'a'.repeat(64); },
  });
  const result = await inspectNoaaSamples(corrupt, asOf);
  assert.deepEqual(result.issues, [
    { source: 'solar', code: 'sample_hash_mismatch', blocking: true },
    { source: 'geomagnetica', code: 'invalid_json', blocking: true },
  ]);
  assert.deepEqual(result.observationHashes, { solar: null, geomagnetica: null });

  const html = await writeSamples(t, { editReceipts: ([xray]) => { xray.contentType = 'text/html'; } });
  assert.deepEqual((await inspectNoaaSamples(html, asOf)).issues, [
    { source: 'solar', code: 'invalid_content_type', blocking: true },
  ]);
});

test('NOAA distingue falha HTTP e erro de transporte sem registrar o corpo ou detalhes privados', async t => {
  const folder = await writeSamples(t, { editReceipts: ([xray, kp]) => {
    xray.status = 503;
    kp.status = null;
    kp.error = 'mensagem de diagnóstico interna';
  } });
  const result = await inspectNoaaSamples(folder, asOf);
  assert.deepEqual(result.issues, [
    { source: 'solar', code: 'upstream_http_error', blocking: false },
    { source: 'geomagnetica', code: 'transport_error', blocking: false },
  ]);
  assert.deepEqual([result.data.solar.availability, result.data.geomagnetica.availability], ['unavailable', 'unavailable']);
  assert.deepEqual([result.sources.solar.status, result.sources.geomagnetica.status], [503, null]);
  assert.deepEqual(result.observationHashes, { solar: null, geomagnetica: null });
  assert.doesNotMatch(JSON.stringify(result), /diagnóstico interna|history|currentXRay/);
});

test('NOAA bloqueia horários inconsistentes e um Kp sem correspondência na série', async t => {
  const folder = await writeSamples(t, { samples: {
    'solar.json': json({ ...solar, currentXRay: { ...solar.currentXRay, timestamp: '2026-12-08T01:49:00Z' } }),
    'geomagnetica.json': json({ ...geomagnetica, history: [{ time_tag: kpAt, kp: 2 }] }),
  } });
  const result = await inspectNoaaSamples(folder, asOf);
  assert.deepEqual(result.issues, [
    { source: 'solar', code: 'invalid_observation_time', blocking: true },
    { source: 'geomagnetica', code: 'invalid_observation_value', blocking: true },
  ]);
  assert.deepEqual(result.observationHashes, { solar: null, geomagnetica: null });
});
