import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { appendFile, cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { readDailyCandidate, runDaily } from './daily.mjs';
import { localDate, sha256 } from './dados.mjs';
import { shareFilename } from './share-image.mjs';

const workflowPath = '.github/workflows/card-private-pilot.yml';
const captureTag = 'schumann-pilot-input';
const dayMillis = 86_400_000;
const maxArtifactBytes = 8_000_000;
// Leave room for ZIP metadata when storing the verified files without compression.
const maxPayloadBytes = 7_500_000;
const validStates = ['candidate', 'blocked', 'unchanged'];
const execute = promisify(execFile);

/** Seven fixed civil dates, evaluated in São Paulo even on a UTC runner. */
export function pilotDates(start) {
  assert.match(start ?? '', /^\d{4}-\d{2}-\d{2}$/, 'Configure a data inicial do piloto.');
  const time = Date.parse(start + 'T00:00:00Z');
  assert.ok(Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === start,
    'Data inicial do piloto inválida.');
  return Array.from({ length: 7 }, (_, index) => new Date(time + index * dayMillis).toISOString().slice(0, 10));
}

export const artifactName = (start, slot) => `schumann-card-pilot-${start}-${slot}`;

async function privateJson(file, expectedHash) {
  const info = await lstat(file);
  assert.ok(info.isFile() && info.size > 0 && info.size <= 128_000, 'Registro privado inválido.');
  const bytes = await readFile(file);
  if (expectedHash) assert.equal(sha256(bytes), expectedHash, 'Hash do registro privado divergente.');
  return JSON.parse(bytes);
}

async function verifyCheckpoint(folder, start, slot) {
  const checkpoint = await privateJson(join(folder, 'checkpoint.json'));
  assert.deepEqual([checkpoint.version, checkpoint.start, checkpoint.slot], [1, start, slot],
    'Checkpoint pertence a outro piloto ou dia.');
  const report = await privateJson(join(folder, 'report.json'), checkpoint.reportSha256);
  assert.match(checkpoint.reportSha256, /^[a-f0-9]{64}$/);
  assert.ok(validStates.includes(report.state) && report.date === slot && report.publication?.allowed === false,
    'Relatório do checkpoint inválido.');
  const date = checkpoint.candidate?.date;
  assert.ok(checkpoint.candidate === null || (typeof date === 'string' &&
    /^[a-f0-9]{24}$/.test(checkpoint.candidate.id)), 'Referência à candidata inválida.');
  const includesEdition = report.state === 'candidate';
  assert.ok(!includesEdition || date === slot, 'Candidata do dia ausente.');
  if (date) {
    assert.ok(pilotDates(start).includes(date) && (includesEdition ? date === slot : date < slot),
      'Checkpoint aponta para candidata fora do período.');
    assert.match(checkpoint.candidate.reportSha256, /^[a-f0-9]{64}$/);
    assert.match(checkpoint.candidate.manifestSha256, /^[a-f0-9]{64}$/);
  }
  const entries = await readdir(folder);
  assert.deepEqual(entries.sort(), ['checkpoint.json', 'report.json', ...(includesEdition ? [date] : [])].sort(),
    'Arquivos inesperados no checkpoint.');
  if (includesEdition) {
    const candidate = join(folder, date);
    const edition = join(candidate, 'edition');
    for (const directory of [candidate, edition]) assert.ok((await lstat(directory)).isDirectory());
    assert.deepEqual((await readdir(candidate)).sort(), ['edition', 'report.json']);
    const report = await privateJson(join(candidate, 'report.json'), checkpoint.candidate.reportSha256);
    const manifest = await privateJson(join(edition, 'preview.json'), checkpoint.candidate.manifestSha256);
    assert.equal(report.editionId, checkpoint.candidate.id);
    const files = ['preview.json', 'card.png', 'og.png', shareFilename(manifest.sharingImages[0].sha256)];
    assert.deepEqual((await readdir(edition)).sort(), files.sort(), 'Arquivos inesperados na edição privada.');
    let bytes = 0;
    for (const file of [join(folder, 'checkpoint.json'), join(folder, 'report.json'),
      join(candidate, 'report.json'), ...files.map(name => join(edition, name))]) {
      const info = await lstat(file);
      assert.ok(info.isFile() && info.size <= 3_000_000, 'Arquivo da candidata inválido.');
      bytes += info.size;
    }
    assert.ok(bytes <= maxPayloadBytes, 'Pacote da candidata excede o limite de armazenamento.');
    await readDailyCandidate(candidate);
  }
  return checkpoint.candidate ?? null;
}

/**
 * Prepare only the next private artifact. The storage adapter has read-only access.
 * The workflow uploads the verified output with native expiration after this returns.
 */
export async function preparePrivateSlot({ start, now, capture, output, workspace }, backend, daily = runDaily) {
  const days = pilotDates(start);
  const slot = localDate(now);
  const index = days.indexOf(slot);
  if (index < 0) return { state: 'outside_window' };
  await backend.assertPrivate();
  const temporary = await mkdtemp(join(tmpdir(), 'schumann-private-pilot-'));
  try {
    const archive = join(temporary, 'archive');
    await mkdir(archive);
    let previous = null;
    let previousSlot = null;
    // Never fall back to an older watermark if yesterday's record was lost.
    for (const date of days.slice(Math.max(0, index - 1), index + 1).reverse()) {
      const artifact = await backend.find(artifactName(start, date));
      if (!artifact) continue;
      const restored = join(temporary, 'restored');
      await mkdir(restored);
      await backend.download(artifact, restored);
      previous = await verifyCheckpoint(restored, start, date);
      let original = restored;
      if (previous && previous.date !== date) {
        const candidateArtifact = await backend.find(artifactName(start, previous.date));
        assert.ok(candidateArtifact, 'Artefato original da candidata indisponível.');
        original = join(temporary, 'original');
        await mkdir(original);
        await backend.download(candidateArtifact, original);
        assert.deepEqual(await verifyCheckpoint(original, start, previous.date), previous,
          'Referência à candidata não confere com o artefato original.');
      }
      if (date === slot) return { state: 'reused', slot };
      previousSlot = date;
      if (previous) await cp(join(original, previous.date), join(archive, previous.date), { recursive: true });
      break;
    }
    assert.ok(index === 0 || previousSlot, 'Checkpoint anterior ausente. Pause e verifique o histórico do piloto.');

    const tomsk = capture ?? join(temporary, 'tomsk');
    let result;
    if (!capture) {
      await mkdir(tomsk, { mode: 0o700 });
      try {
        await backend.downloadCapture(tomsk);
      } catch {
        result = {
          date: slot, timezone: 'America/Sao_Paulo', startedAt: now, state: 'blocked',
          publication: { allowed: false, blockers: ['pilot_only'] },
          issues: [{ source: 'tomsk', code: 'private_capture_unavailable', blocking: true }],
        };
      }
    }
    result ??= await daily({ archive, tomsk, showArchivePeriod: true });
    assert.equal(result.date, slot, 'A execução atravessou o limite do dia local.');
    assert.equal(result.publication?.allowed, false);
    assert.ok(validStates.includes(result.state));

    const destination = resolve(output);
    const checkout = await realpath(workspace);
    const destinationParent = await realpath(resolve(destination, '..'));
    assert.ok(destinationParent !== checkout && !destinationParent.startsWith(checkout + sep),
      'A saída privada precisa ficar fora do checkout.');
    await mkdir(destination, { mode: 0o700 });
    const { directory, reused, ...report } = result;
    const reportBytes = Buffer.from(JSON.stringify(report, null, 2) + '\n');
    await writeFile(join(destination, 'report.json'), reportBytes);
    let candidate = previous;
    if (result.state === 'candidate') {
      const folder = join(archive, slot);
      await readDailyCandidate(folder);
      candidate = {
        date: slot, id: result.editionId,
        reportSha256: sha256(await readFile(join(folder, 'report.json'))),
        manifestSha256: sha256(await readFile(join(folder, 'edition', 'preview.json'))),
      };
      await cp(folder, join(destination, slot), { recursive: true });
    }
    await writeFile(join(destination, 'checkpoint.json'), JSON.stringify({
      version: 1, start, slot, previousSlot, reportSha256: sha256(reportBytes), candidate,
    }, null, 2) + '\n');
    await verifyCheckpoint(destination, start, slot);
    await backend.assertPrivate();
    return { state: result.state, slot, artifact: artifactName(start, slot) };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

/** GitHub reads use only the ephemeral Actions job token. */
export function githubPrivateArchive({ repository, token, ref, call }) {
  assert.match(repository ?? '', /^[\w.-]+\/[\w.-]+$/);
  assert.notEqual(repository.toLowerCase(), 'marcueba/ressonancia-schumann', 'O repositório de produção fica fora do piloto.');
  assert.ok(token || call, 'Token temporário do job indisponível.');
  const gh = call ?? (async args => (await execute('gh', args, {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, GH_TOKEN: token, GH_PROMPT_DISABLED: '1' },
    timeout: 16_000, maxBuffer: 1_000_000,
  })).stdout);
  const api = async (path = '') => JSON.parse(await gh(['api', `repos/${repository}${path}`]));
  let info;
  return {
    async assertPrivate() {
      info = await api();
      assert.ok(info.private === true && info.visibility === 'private' && info.fork === false &&
        ref === `refs/heads/${info.default_branch}`, 'O piloto exige a branch padrão de um repositório privado independente.');
    },
    async find(name) {
      assert.ok(info);
      const { total_count, artifacts } = await api(`/actions/artifacts?name=${encodeURIComponent(name)}&per_page=2`);
      if (total_count === 0) return null;
      assert.equal(total_count, 1, 'Existe mais de um registro do mesmo dia.');
      const [artifact] = artifacts;
      assert.ok(artifact.name === name && artifact.expired === false &&
        Number.isSafeInteger(artifact.size_in_bytes) && artifact.size_in_bytes > 0 &&
        artifact.size_in_bytes <= maxArtifactBytes, 'Artefato inválido ou expirado.');
      const runId = artifact.workflow_run?.id;
      assert.ok(Number.isSafeInteger(runId) && runId > 0);
      const run = await api(`/actions/runs/${runId}/attempts/1`);
      assert.ok(run.id === runId && run.run_attempt === 1 && run.path === workflowPath && run.repository?.id === info.id &&
        run.head_repository?.id === info.id && run.head_branch === info.default_branch &&
        run.status === 'completed' && run.conclusion === 'success' &&
        ['schedule', 'workflow_dispatch'].includes(run.event), 'Origem do checkpoint não autorizada.');
      return { name, runId };
    },
    async download({ name, runId }, directory) {
      await gh(['run', 'download', String(runId), '--repo', repository, '--name', name, '--dir', directory]);
    },
    async downloadCapture(directory) {
      assert.ok(info);
      const limits = new Map([['tomsk.jpg', 1_000_000], ['coleta.json', 64_000]]);
      const sizes = new Map();
      const { assets } = await api(`/releases/tags/${captureTag}`);
      for (const [name, limit] of limits) {
        const asset = assets.find(item => item.name === name);
        assert.ok(asset?.state === 'uploaded' && Number.isSafeInteger(asset.size) && asset.size > 0 && asset.size <= limit,
          'Captura privada ou recibo ausente ou fora dos limites.');
        sizes.set(name, asset.size);
      }
      await gh(['release', 'download', captureTag, '--repo', repository,
        '--pattern', 'tomsk.jpg', '--pattern', 'coleta.json', '--dir', directory]);
      for (const [name, size] of sizes) {
        const file = await lstat(join(directory, name));
        assert.ok(file.isFile() && file.size === size, 'Captura privada inválida.');
      }
    },
  };
}

if (process.argv[1] && process.argv[1] !== '-' && await realpath(fileURLToPath(import.meta.url)) === await realpath(process.argv[1])) {
  try {
    assert.ok(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_RUN_ATTEMPT === '1' && process.env.GITHUB_OUTPUT &&
      process.env.CARD_PILOT_ENABLED === 'true' && process.env.CARD_PILOT_RIGHTS_CONFIRMED === 'true' &&
      process.env.CARD_PILOT_NOTIFICATIONS_OFF === 'true', 'Ativação privada do piloto não confirmada.');
    const token = process.env.GH_TOKEN;
    delete process.env.GH_TOKEN;
    const backend = githubPrivateArchive({ repository: process.env.GITHUB_REPOSITORY, token, ref: process.env.GITHUB_REF });
    const result = await preparePrivateSlot({
      start: process.env.CARD_PILOT_START_DATE, now: new Date().toISOString(),
      capture: undefined,
      workspace: process.env.GITHUB_WORKSPACE,
      output: join(process.env.RUNNER_TEMP, 'schumann-card-pilot-output'),
    }, backend);
    if (result.artifact) await appendFile(process.env.GITHUB_OUTPUT, `artifact=${result.artifact}\n`);
    console.log(`Estado do piloto: ${result.state}.`);
  } catch (error) {
    // Never print the request, subprocess output, paths, or private report.
    const message = error instanceof assert.AssertionError ? error.message.split('\n')[0]
      : 'Falha de validação, execução ou armazenamento privado.';
    console.error(message);
    process.exitCode = 1;
  }
}
