import assert from 'node:assert/strict';
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { artifactName, githubPrivateArchive, pilotDates, preparePrivateSlot } from '../scripts/card/private-pilot.mjs';
import { shareFilename } from '../scripts/card/share-image.mjs';

const start = '2026-12-09';
const firstClock = '2026-12-09T10:00:00.000Z';
const nextClock = '2026-12-10T10:00:00.000Z';
const phaseOne = new URL('../server/assets/cards/6c04c036d2b9870e94c3343d/', import.meta.url);
const source = JSON.parse(await readFile(new URL('manifest.json', phaseOne), 'utf8'));

function testBackend(archives: Map<string, string>) {
  return {
    assertPrivate: async () => {},
    find: async (name: string) => archives.has(name) ? { name, runId: 1 } : null,
    download: async ({ name }: { name: string }, directory: string) => {
      await cp(archives.get(name)!, directory, { recursive: true });
    },
    downloadCapture: async (_directory: string) => assert.fail('captura externa não faz parte deste teste'),
  };
}

async function renderFixture({ archive }: { archive: string }) {
  const slot = join(archive, start);
  const edition = join(slot, 'edition');
  await mkdir(edition, { recursive: true });
  const snapshot = structuredClone(source);
  snapshot.localPreview = true;
  snapshot.generatedAt = firstClock;
  delete snapshot.canonical;
  for (const asset of Object.values<{ publicUrl?: string }>(snapshot.assets)) delete asset.publicUrl;
  delete snapshot.sharingImages[0].publicUrl;
  const report = { state: 'candidate', date: start, editionId: snapshot.id, asOf: firstClock, publication: { allowed: false } };
  await writeFile(join(slot, 'report.json'), JSON.stringify(report));
  await writeFile(join(edition, 'preview.json'), JSON.stringify(snapshot));
  for (const file of ['card.png', 'og.png', shareFilename(snapshot.sharingImages[0].sha256)]) {
    await copyFile(new URL(file, phaseOne), join(edition, file));
  }
  return { ...report, directory: slot, reused: false };
}

test('piloto usa sete datas civis e encerra a janela automaticamente', async () => {
  assert.deepEqual(pilotDates('2026-12-29'), [
    '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04',
  ]);
  assert.throws(() => pilotDates('2026-02-30'), /inválida/);
  const never = { ...testBackend(new Map()), assertPrivate: async () => assert.fail('nenhum acesso fora da janela') };
  const options = { start, now: '2026-12-09T01:59:00Z', output: '/não-utilizado', capture: '/não-utilizado', workspace: '/não-utilizado' };
  assert.deepEqual(await preparePrivateSlot(options, never), { state: 'outside_window' });
  assert.deepEqual(await preparePrivateSlot({ ...options, now: '2026-12-16T10:00:00Z' }, never), { state: 'outside_window' });
});

test('artefato privado carrega a candidata anterior por bloqueios e reaproveita rodada do mesmo dia', async t => {
  const root = await mkdtemp(join(tmpdir(), 'schumann-pilot-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const archives = new Map<string, string>();
  const backend = testBackend(archives);
  const opts = { start, now: firstClock, output: join(root, 'first'), capture: '/teste', workspace: process.cwd() };
  const first = await preparePrivateSlot(opts, backend, renderFixture);
  assert.equal(first.artifact, artifactName(start, start));
  archives.set(first.artifact!, opts.output);
  const repeated = await preparePrivateSlot({ ...opts, output: join(root, 'repeated') }, backend, async () => {
    assert.fail('o mesmo dia não pode consultar nem compor de novo');
  });
  assert.deepEqual(repeated, { state: 'reused', slot: start });

  const secondOutput = join(root, 'second');
  const second = await preparePrivateSlot({ ...opts, now: nextClock, output: secondOutput }, backend, async ({ archive }) => {
    assert.deepEqual(await readdir(archive), [start]);
    return { state: 'blocked', date: '2026-12-10', publication: { allowed: false }, issues: [{ code: 'no_verified_observation' }] };
  });
  assert.equal(second.state, 'blocked');
  assert.deepEqual((await readdir(secondOutput)).sort(), ['checkpoint.json', 'report.json']);
  const saved = JSON.parse(await readFile(join(secondOutput, 'checkpoint.json'), 'utf8'));
  assert.equal(saved.candidate.date, start);
  assert.equal(saved.previousSlot, start);

  await assert.rejects(preparePrivateSlot({ ...opts, now: '2026-12-11T10:00:00Z', output: join(root, 'third') }, backend),
    /Checkpoint anterior ausente/);

  archives.set(second.artifact!, secondOutput);
  const resumed = await preparePrivateSlot({ ...opts, now: '2026-12-11T10:00:00Z', output: join(root, 'third-good') }, backend, async ({ archive }) => {
    assert.deepEqual(await readdir(archive), [start]);
    return { state: 'unchanged', date: '2026-12-11', publication: { allowed: false } };
  });
  assert.equal(resumed.state, 'unchanged');
  await writeFile(join(opts.output, start, 'edition', 'card.png'), 'corrompido');
  await assert.rejects(preparePrivateSlot({ ...opts, now: '2026-12-11T10:00:00Z', output: join(root, 'third') }, backend, async () => {
    assert.fail('checkpoint corrompido não pode acionar coleta');
  }));
});

test('ausência de histórico e mudanças de visibilidade interrompem a execução', async t => {
  const root = await mkdtemp(join(tmpdir(), 'schumann-pilot-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const empty = testBackend(new Map());
  const opts = { start, now: nextClock, output: join(root, 'out'), capture: '/teste', workspace: process.cwd() };
  await assert.rejects(preparePrivateSlot(opts, empty), /Checkpoint anterior ausente/);

  let checks = 0;
  const changed = { ...empty, assertPrivate: async () => {
    if (++checks === 2) throw new Error('repositório passou a público');
  } };
  await assert.rejects(preparePrivateSlot({ ...opts, now: firstClock }, changed, renderFixture), /passou a público/);
  assert.equal(checks, 2);

  const blockedPath = join(root, 'capture-blocked');
  const blocked = await preparePrivateSlot({ ...opts, now: firstClock, output: blockedPath, capture: undefined }, {
    ...empty, downloadCapture: async () => { throw new Error('entrada ausente'); },
  }, async () => assert.fail('sem captura não há coleta NOAA'));
  assert.equal(blocked.state, 'blocked');
  const report = JSON.parse(await readFile(join(blockedPath, 'report.json'), 'utf8'));
  assert.equal(report.issues[0].code, 'private_capture_unavailable');
});

test('restauração rejeita repositório público e artefatos de outro workflow ou duplicados', async () => {
  const name = artifactName(start, start);
  const repository = 'marcueba/pilot-test';
  const repo = { id: 100, private: true, visibility: 'private', default_branch: 'main' };
  const artifact = { name, expired: false, size_in_bytes: 200, workflow_run: { id: 1000 } };
  const run = { path: '.github/workflows/card-private-pilot.yml', repository: { id: 100 }, head_repository: { id: 100 },
    head_branch: 'main', status: 'completed', conclusion: 'success', event: 'workflow_dispatch' };
  const make = (owner = repo, artifacts = [artifact], origin = run) => githubPrivateArchive({
    repository, ref: 'refs/heads/main', token: undefined,
    call: async ([method, path]: string[]) => {
      assert.equal(method, 'api');
      if (path.includes('/actions/artifacts?')) return JSON.stringify({ artifacts, total_count: artifacts.length });
      if (path.endsWith('/actions/runs/1000')) return JSON.stringify(origin);
      assert.equal(path, 'repos/' + repository);
      return JSON.stringify(owner);
    },
  });
  const publicRepo = make({ ...repo, private: false, visibility: 'public' });
  await assert.rejects(publicRepo.assertPrivate(), /privado/);
  assert.throws(() => githubPrivateArchive({ repository: 'marcueba/ressonancia-schumann', ref: 'refs/heads/main',
    token: undefined, call: async () => assert.fail('a produção não deve ser consultada') }), /produção/);
  const good = make();
  await good.assertPrivate();
  assert.deepEqual(await good.find(name), { name, runId: 1000 });
  const duplicate = make(repo, [artifact, artifact]);
  await duplicate.assertPrivate();
  await assert.rejects(duplicate.find(name), /mais de um/);
  const other = make(repo, [artifact], { ...run, path: '.github/workflows/schumann-cron.yml' });
  await other.assertPrivate();
  await assert.rejects(other.find(name), /Origem do checkpoint/);
  const expired = make(repo, [{ ...artifact, expired: true }]);
  await expired.assertPrivate();
  await assert.rejects(expired.find(name), /expirado/);
});

test('entrada privada usa somente os dois anexos revisados e rejeita tamanho divergente', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'schumann-pilot-capture-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const repo = 'marcueba/pilot-test';
  let size = Buffer.byteLength('jpeg-fixture');
  let downloads = 0;
  const archive = githubPrivateArchive({ repository: repo, ref: 'refs/heads/main', token: undefined,
    call: async (args: string[]) => {
      if (args[0] === 'release') {
        downloads++;
        assert.deepEqual(args, ['release', 'download', 'schumann-pilot-input', '--repo', repo,
          '--pattern', 'tomsk.jpg', '--pattern', 'coleta.json', '--dir', directory]);
        await writeFile(join(directory, 'tomsk.jpg'), 'jpeg-fixture');
        await writeFile(join(directory, 'coleta.json'), '[]');
        return '';
      }
      if (args[1].endsWith('/releases/tags/schumann-pilot-input')) {
        return JSON.stringify({ assets: [{ name: 'tomsk.jpg', state: 'uploaded', size },
          { name: 'coleta.json', state: 'uploaded', size: 2 }] });
      }
      return JSON.stringify({ id: 100, private: true, visibility: 'private', default_branch: 'main' });
    },
  });
  await archive.assertPrivate();
  await archive.downloadCapture(directory);
  assert.equal(downloads, 1);
  size = 1_000_001;
  await assert.rejects(archive.downloadCapture(directory), /fora dos limites/);
  assert.equal(downloads, 1);
});

test('workflow tem controle de privacidade, retenção e concorrência e nasce sem agenda', async () => {
  const yaml = await readFile(new URL('../.github/workflows/card-private-pilot.yml', import.meta.url), 'utf8');
  assert.match(yaml, /on:\s+workflow_dispatch:/);
  assert.doesNotMatch(yaml, /^\s*(schedule|pull_request|push):/m);
  assert.match(yaml, /github\.event\.repository\.private == true/);
  for (const gate of ['CARD_PILOT_ENABLED', 'CARD_PILOT_RIGHTS_CONFIRMED', 'CARD_PILOT_NOTIFICATIONS_OFF']) {
    assert.match(yaml, new RegExp(`vars\\.${gate} == 'true'`));
  }
  assert.match(yaml, /retention-days: 14/);
  assert.match(yaml, /cancel-in-progress: false/);
  assert.match(yaml, /overwrite: false/);
  assert.doesNotMatch(yaml, /secrets\.|contents:\s*write|actions:\s*write/);
});
