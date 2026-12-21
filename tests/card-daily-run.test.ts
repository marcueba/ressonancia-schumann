import assert from 'node:assert/strict';
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { reasonOf, runDaily } from '../scripts/card/daily.mjs';
import { publishCard } from '../scripts/card/publicar.mjs';
import { inspectNoaaSamples } from '../scripts/card/daily-inputs.mjs';
import { dimensions, origins, sha256, tomskCredit, tomskSource } from '../scripts/card/dados.mjs';
import { shareFilename } from '../scripts/card/share-image.mjs';
import { NotReady } from '../scripts/card/edicao-do-dia.mjs';
import { assertPublicEdition, axisLabel, bgsDayFor, cardSpectrogramMetadata } from '../scripts/card/spectrograms.mjs';

const archive = new URL('../server/assets/cards/6c04c036d2b9870e94c3343d/', import.meta.url);
const approved = JSON.parse(await readFile(new URL('manifest.json', archive), 'utf8'));
// The day's material, with the registered hashes standing in for new images.
function graphics(asOf: string) {
  const firstDay = new Date(Date.parse(asOf) - 2 * 86_400_000).toISOString().slice(0, 10);
  const { sha256: hash, authorization } = approved.spectrograms.tomsk;
  return {
    bgs: approved.spectrograms.bgs.map((channel: object) => ({ ...channel, observedPeriod: { date: bgsDayFor(asOf) } })),
    tomsk: { src: '', sha256: hash, capturedAt: asOf, observedAt: new Date(Date.parse(asOf) - 45 * 60_000).toISOString(), firstDay,
      axisLabel: axisLabel(firstDay), frequencies: { f1: 7.51, f2: 14.1, f3: 20.2 }, sourceUrl: tomskSource, credit: tomskCredit, authorization },
  };
}
const options = (archive: string, samples: string, asOf: string) => ({ archive, samples, asOf });
const loadGraphics = async (_samples: string, asOf: string) => graphics(asOf);
const put = (path: string, value: unknown) => writeFile(path, JSON.stringify(value));
const read = async (path: string) => JSON.parse(await readFile(path, 'utf8'));

async function samplesAt(folder: string, at: string, { solarStatus = 200, geoStatus = 200, corrupt = false } = {}) {
  await mkdir(folder, { recursive: true });
  const solar = {
    success: true, available: true, dataSource: 'NOAA SWPC',
    productMetadata: { xray: { state: 'available', kind: 'measurement', timePrecision: 'timestamp', observedAt: at } },
    currentXRay: { timestamp: at, flux: 5.1e-7, energy: '0.1-0.8nm', satellite: 18, flareClass: 'B5.1' },
  };
  const geo = {
    success: true, available: true, dataSource: 'NOAA SWPC',
    timestamp: at, currentKp: 1.67, history: [{ time_tag: at, kp: 1.67 }],
  };
  const receipts = await Promise.all(([
    ['solar.json', solarStatus, solar], ['geomagnetica.json', geoStatus, geo],
  ] as const).map(async ([file, status, payload]) => {
    const meta = { file, url: origins[file], status, fetchedAt: at };
    if (status !== 200) return meta;
    const bytes = Buffer.from(JSON.stringify(payload));
    await writeFile(join(folder, file), bytes);
    return { ...meta, contentType: 'application/json', size: bytes.length,
      sha256: corrupt && file === 'solar.json' ? '0'.repeat(64) : sha256(bytes) };
  }));
  await put(join(folder, 'coleta.json'), receipts);
}

async function renderFixture(script: string, args: string[]) {
  // Keep the test independent of Chrome, private Tomsk bytes and outside network.
  if (script === './gerar-compartilhamento.mjs') return;
  assert.equal(script, './gerar.mjs');
  const [samples, output, , clock] = args;
  const asOf = clock.slice('--as-of='.length);
  const id = sha256(asOf).slice(0, 24);
  const destination = join(output, id);
  await mkdir(destination, { recursive: true });
  const { data } = await inspectNoaaSamples(samples, asOf);
  const manifest = structuredClone(approved);
  Object.assign(manifest, {
    id, generatedAt: asOf, canonical: `https://ressonanciaschumann.com/cartao/${id}`,
    spectrograms: cardSpectrogramMetadata(graphics(asOf)),
    data: { ...data, tomsk: { presentation: 'spectrogram', sourceUrl: tomskSource } },
  });
  for (const [kind, [, , filename]] of Object.entries(dimensions)) {
    manifest.assets[kind].publicUrl = manifest.canonical + '/' + filename;
    await copyFile(new URL(filename, archive), join(destination, filename));
  }
  const share = shareFilename(manifest.sharingImages[0].sha256);
  manifest.sharingImages[0].publicUrl = manifest.canonical + '/' + share;
  await copyFile(new URL(share, archive), join(destination, share));
  await put(join(destination, 'manifest.json'), manifest);
  await put(join(output, 'latest.json'), { id });
}

test('sete slots silenciosos preservam edições e registram repetição, falha e recuperação', async t => {
  const root = await mkdtemp(join(tmpdir(), 'schumann-daily-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const output = join(root, 'archive');
  const first = join(root, 'first');
  const clock = (day: number) => `2026-12-${String(day).padStart(2, '0')}T10:00:00Z`;
  await samplesAt(first, clock(9));
  const run = (day: number, input = first, render = renderFixture) =>
    runDaily(options(output, input, clock(day)), { run: render, loadGraphics });
  const day1 = await run(9);
  assert.equal(day1.state, 'candidate');
  assert.equal(day1.publication.allowed, false);
  assert.equal(day1.sources.tomsk.sameHashAsPrevious, true);
  assert.ok(day1.sources.bgs.every((channel: { sameHashAsPrevious: boolean }) => channel.sameHashAsPrevious));

  const day2 = await run(10);
  assert.equal(day2.state, 'unchanged');
  assert.ok(day2.issues.some(entry => entry.code === 'observation_repeated'));
  assert.equal(day2.sources.solar.state, 'stale');

  const bad = join(root, 'bad');
  await samplesAt(bad, clock(11), { corrupt: true });
  const day3 = await run(11, bad);
  assert.equal(day3.state, 'blocked');
  assert.ok(day3.issues.some(entry => entry.code === 'sample_hash_mismatch'));

  const offline = join(root, 'offline');
  await samplesAt(offline, clock(12), { solarStatus: 503, geoStatus: 503 });
  const day4 = await run(12, offline);
  assert.equal(day4.state, 'blocked');
  assert.ok(day4.issues.some(entry => entry.code === 'no_verified_observation'));

  const partial = join(root, 'partial');
  await samplesAt(partial, clock(13), { geoStatus: 503 });
  const day5 = await run(13, partial);
  assert.equal(day5.state, 'candidate');
  assert.equal(day5.sources.geomagnetica.state, 'unavailable');
  assert.deepEqual(day5.watermarks.geomagnetica, day1.watermarks.geomagnetica);

  const next = join(root, 'next');
  await samplesAt(next, clock(14));
  const day6 = await run(14, next, async () => { throw new Error('Falha controlada'); });
  assert.equal(day6.state, 'blocked');
  assert.ok(day6.issues.some(entry => entry.code === 'render_failed'));
  assert.equal(day6.previousEditionId, day5.editionId);

  const last = join(root, 'last');
  await samplesAt(last, clock(15));
  const day7 = await run(15, last);
  assert.equal(day7.state, 'candidate');
  assert.equal(day7.previousEditionId, day5.editionId);
  const reused = await run(15, last, async () => { throw new Error('O slot concluído deve ser reaproveitado.'); });
  assert.equal(reused.reused, true);
  assert.equal(reused.editionId, day7.editionId);

  assert.deepEqual((await readdir(output)).filter(name => /^2026/.test(name)).sort(), [
    '2026-12-09', '2026-12-13', '2026-12-15',
  ]);
  assert.ok(!(await readdir(output)).some(name => name === 'latest.json' || name.startsWith('.work-')));
  const privateManifest = await read(join(day7.directory, 'edition', 'preview.json'));
  assert.equal(privateManifest.canonical, undefined);
  assert.equal(privateManifest.sharingImages[0].publicUrl, undefined);
  assert.throws(() => assertPublicEdition(privateManifest), /avaliação local/);
  await assert.rejects(read(join(day7.directory, 'edition', 'manifest.json')), { code: 'ENOENT' });
});

test('execuções concorrentes fecham um slot e um artefato corrompido bloqueia a reutilização', async t => {
  const root = await mkdtemp(join(tmpdir(), 'schumann-daily-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'samples');
  const asOf = '2026-12-09T10:00:00Z';
  await samplesAt(source, asOf);
  const start = () => runDaily(options(join(root, 'archive'), source, asOf), { run: renderFixture, loadGraphics });
  const pair = await Promise.all([start(), start()]);
  assert.deepEqual(pair.map(report => report.reused).sort(), [false, true]);
  assert.equal(pair[0].editionId, pair[1].editionId);
  await writeFile(join(pair[0].directory, 'edition', 'card.png'), 'corrompido');
  const blocked = await start();
  assert.equal(blocked.state, 'blocked');
  assert.ok(blocked.issues.some(entry => entry.code === 'invalid_saved_slot'));
});

test('relatório com marcadores NOAA ou proveniência divergentes bloqueia a reutilização e a edição seguinte', async t => {
  const root = await mkdtemp(join(tmpdir(), 'schumann-daily-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'samples');
  const output = join(root, 'archive');
  const firstDay = '2026-12-09T10:00:00Z';
  const nextDay = '2026-12-10T10:00:00Z';
  await samplesAt(source, firstDay);
  const original = await runDaily(options(output, source, firstDay), { run: renderFixture, loadGraphics });
  assert.equal(original.state, 'candidate');
  const reportPath = join(original.directory, 'report.json');
  const report = await read(reportPath);
  const changes = [
    { ...report, watermarks: undefined },
    { ...report, watermarks: { ...report.watermarks, solar: { ...report.watermarks.solar, sha256: '0'.repeat(64) } } },
    { ...report, sources: { ...report.sources, tomsk: { ...report.sources.tomsk, sha256: '0'.repeat(64) } } },
    { ...report, sources: { ...report.sources, bgs: report.sources.bgs.slice(1) } },
  ];
  let calls = 0;
  const shouldNotLoadOrRender = async () => {
    calls++;
    throw new Error('O executor precisa bloquear antes de consultar ou compor.');
  };
  const dependencies = { run: shouldNotLoadOrRender, loadGraphics: shouldNotLoadOrRender };
  for (const changed of changes) {
    await put(reportPath, changed);
    const repeat = await runDaily(options(output, source, firstDay), dependencies);
    assert.equal(repeat.state, 'blocked');
    assert.ok(repeat.issues.some(issue => issue.code === 'invalid_saved_slot'));
    const next = await runDaily(options(output, source, nextDay), dependencies);
    assert.equal(next.state, 'blocked');
    assert.ok(next.issues.some(issue => issue.code === 'invalid_previous_edition'));
    assert.deepEqual(await read(reportPath), JSON.parse(JSON.stringify(changed)));
  }
  assert.equal(calls, 0);
  assert.ok(!(await readdir(output)).includes('2026-12-10'));
});

test('candidata permanece restrita ao proprietário sob uma raiz existente de modo 0755', { skip: process.platform === 'win32' }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'schumann-daily-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'samples');
  const output = join(root, 'archive');
  const asOf = '2026-12-09T10:00:00Z';
  await mkdir(output);
  await chmod(output, 0o755);
  await samplesAt(source, asOf);
  const report = await runDaily(options(output, source, asOf), { run: renderFixture, loadGraphics });
  assert.equal(report.state, 'candidate');
  assert.equal((await stat(report.directory)).mode & 0o777, 0o700);
  assert.equal((await stat(output)).mode & 0o777, 0o755);
});

test('recusa captura inválida e destino dentro do checkout', async t => {
  const root = await mkdtemp(join(tmpdir(), 'schumann-daily-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const job = options(join(root, 'archive'), root, '2026-12-09T10:00:00Z');
  const blocked = await runDaily(job, { loadGraphics: async () => { throw new Error('Hash desconhecido'); } });
  assert.equal(blocked.state, 'blocked');
  assert.ok(blocked.issues.some(entry => entry.code === 'invalid_material'));
  await assert.rejects(runDaily({ ...job, archive: 'server/assets/cards' }), /privado fora/);
});

test('sem a imagem do BGS ou a leitura de Tomsk do dia a rotina espera e não gera cartão', async t => {
  const root = await mkdtemp(join(tmpdir(), 'schumann-daily-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'samples'), archive = join(root, 'archive'), asOf = '2026-12-09T11:30:00Z';
  await samplesAt(source, asOf);
  let calls = 0;
  const run = async (script: string, args: string[]) => { calls++; return renderFixture(script, args); };
  for (const [origin, code] of [['bgs', 'image_of_day_missing'], ['tomsk', 'reading_of_day_missing']]) {
    const waiting = await runDaily(options(archive, source, asOf), { run, loadGraphics: async () => { throw new NotReady(origin, code); } });
    assert.equal(waiting.state, 'waiting');
    assert.deepEqual(waiting.issues, [{ source: origin, code, blocking: true }]);
  }
  assert.equal(calls, 0);
  const yesterday = { ...graphics(asOf), bgs: graphics('2026-12-08T11:30:00Z').bgs };
  assert.equal((await runDaily(options(archive, source, asOf), { run, loadGraphics: async () => yesterday })).state, 'blocked');
  assert.equal(calls, 0, 'uma imagem de outro dia nunca vira cartão');
  assert.equal((await runDaily(options(archive, source, asOf), { run, loadGraphics })).state, 'candidate');
});

test('envio do cartão: imagens primeiro, registro por último, sem repetir nem trocar o dia', async t => {
  const root = await mkdtemp(join(tmpdir(), 'schumann-publish-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const asOf = '2026-12-09T10:00:00Z', samples = join(root, 'samples'), output = join(root, 'archive');
  await samplesAt(samples, asOf);
  const made = await runDaily(options(output, samples, asOf), { run: renderFixture, loadGraphics });
  assert.equal(made.state, 'candidate');

  const log: string[] = [], rows: any[] = [], files = new Set<string>();
  let failing = 'miniatura';
  const client: any = {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: rows[0] ?? null, error: null }) }) }),
      insert: async (row: any) => { log.push('registro'); rows.push(row); return { error: null }; },
    }),
    storage: { from: () => ({ upload: async (path: string, _bytes: Buffer, settings: any) => {
      assert.deepEqual([settings.upsert, settings.contentType], [false, 'image/jpeg']);
      log.push(path.split('/')[1].split('-')[0]);
      if (failing && path.includes(failing)) return { error: { statusCode: '500', message: 'falha' } };
      if (files.has(path)) return { error: { statusCode: '409', message: 'já existe' } };
      files.add(path);
      return { error: null };
    } }) },
  };
  const convert = async () => ({ card: Buffer.from('cartao'), thumb: Buffer.from('miniatura') });
  const publish = () => publishCard({ archive: output, date: '2026-12-09', client, convert });

  await assert.rejects(publish, /miniatura falhou/);
  assert.equal(rows.length, 0, 'sem todas as imagens, o site não muda');
  failing = '';
  log.length = 0;
  assert.equal((await publish()).state, 'published');
  assert.deepEqual(log, ['cartao', 'link', 'miniatura', 'registro']);
  assert.equal(rows[0].card_date, '2026-12-09');
  assert.equal(rows[0].edition_id, made.editionId);
  assert.match(rows[0].card_path, /^2026-12-09\/cartao-[a-f0-9]{64}\.jpg$/);
  assert.match(rows[0].details.bgs.credit, /^British Geological Survey © UKRI 2026$/);
  assert.equal((await publish()).state, 'already_published');
  assert.equal(rows.length, 1);
});

test('o motivo da recusa sai no relatório, sem a pilha de chamadas', () => {
  const stderr = "node:internal/modules/run_main:107\n    triggerUncaughtException(\n    ^\n\nError: Layout og não coube. Textos fora da área: [{\"text\":\"B1,7\"}]\n    at file:///x/gerar.mjs:1:1\n\nNode.js v22";
  assert.equal(reasonOf({ stderr, message: 'Command failed' }), 'Error: Layout og não coube. Textos fora da área: [{"text":"B1,7"}]');
  assert.equal(reasonOf(new Error('sem stderr')), 'sem stderr');
});
