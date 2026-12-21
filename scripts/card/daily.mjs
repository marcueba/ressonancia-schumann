import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { dimensions, localDate, sha256, validatePng } from './dados.mjs';
import { absolute, inspectNoaaSamples, observationIdentity, sourceNames } from './daily-inputs.mjs';
import { shareAsset, shareFilename } from './share-image.mjs';
import { loadSpectrograms, NotReady } from './edicao-do-dia.mjs';
import { assertCardSpectrograms, assertPublicEdition, cardSpectrogramMetadata } from './spectrograms.mjs';

const repo = await realpath(fileURLToPath(new URL('../../', import.meta.url)));
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const issue = (source, code, blocking = true) => ({ source, code, blocking });
/** The exact reason of a refusal, for the log: the script's own message, without its stack. */
export function reasonOf(error) {
  const text = String(error?.stderr || error?.message || error);
  const lines = text.split('\n').filter(line => !/^\s+at |^node:|^Node\.js/.test(line));
  const start = lines.findIndex(line => /^\w*Error\b.*:/.test(line));
  return lines.slice(Math.max(start, 0)).join('\n').trim().slice(0, 6000);
}
const failure = (source, code, error) => ({ ...issue(source, code), detail: reasonOf(error) });
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const store = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n');
const privateAsset = ({ publicUrl, ...asset }) => asset;
// The card is prepared here; putting it on the site is a separate, authorized step.
const publication = { allowed: false, blockers: ['owner_authorization_pending'] };
const execute = promisify(execFile);

/** Run the checked-in collection and renderers. Browser work never runs in the web service. */
async function runScript(script, args) {
  await execute(process.execPath, [...process.execArgv, fileURLToPath(new URL(script, import.meta.url)), ...args], {
    timeout: script === './coletar.mjs' ? 60_000 : 120_000, maxBuffer: 1_000_000,
  });
}

async function rejectCheckout(location) {
  let directory = location;
  while (true) {
    assert.ok(directory !== repo, 'A simulação exige um arquivo privado fora do checkout.');
    const isCheckout = await access(join(directory, '.git')).then(() => true, error => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
    assert.ok(!isCheckout, 'O arquivo privado precisa ficar fora de qualquer checkout Git.');
    if (directory === dirname(directory)) return;
    directory = dirname(directory);
  }
}

async function privateArchive(path) {
  const output = resolve(path);
  assert.ok(output !== repo && !output.startsWith(repo + sep),
    'A simulação exige um arquivo privado fora do checkout.');
  await rejectCheckout(await realpath(dirname(output)));
  await mkdir(output, { recursive: true, mode: 0o700 });
  const location = await realpath(output);
  await rejectCheckout(location);
  return location;
}

async function verifyImages(folder, snapshot) {
  for (const [kind, [width, height, name]] of Object.entries(dimensions)) {
    const bytes = await readFile(join(folder, name));
    validatePng(bytes, width, height);
    assert.equal(bytes.subarray(-12).toString('hex'), '0000000049454e44ae426082', 'PNG truncado.');
    assert.equal(bytes.length, snapshot.assets[kind].bytes);
    assert.equal(sha256(bytes), snapshot.assets[kind].sha256);
  }
  assert.equal(snapshot.sharingImages?.length, 1);
  const og = snapshot.sharingImages[0];
  const bytes = await readFile(join(folder, shareFilename(og.sha256)));
  const actual = shareAsset(snapshot, bytes);
  assert.deepEqual(snapshot.localPreview ? privateAsset(actual) : actual, og);
}

export async function readDailyCandidate(folder) {
  let report;
  try {
    report = await json(join(folder, 'report.json'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  assert.equal(report.state, 'candidate');
  assert.equal(report.date, basename(folder));
  assert.equal(report.date, localDate(report.asOf));
  assert.equal(report.publication?.allowed, false);
  const snapshot = await json(join(folder, 'edition', 'preview.json'));
  assert.equal(snapshot.localPreview, true);
  assert.equal(snapshot.id, report.editionId);
  assert.equal(snapshot.generatedAt, report.asOf);
  const { localPreview, ...verified } = snapshot;
  assertPublicEdition(verified);
  assert.deepEqual(Object.keys(report.watermarks ?? {}).sort(), [...sourceNames].sort(), 'Marcadores NOAA incompletos.');
  for (const source of sourceNames) {
    const mark = report.watermarks[source];
    const observation = snapshot.data[source];
    const expected = observationIdentity(source, observation);
    assert.ok(mark && ((mark.observedAt === null && mark.sha256 === null) ||
      (typeof mark.observedAt === 'string' && absolute(mark.observedAt) === mark.observedAt &&
        mark.observedAt <= report.asOf && typeof mark.sha256 === 'string' && /^[a-f0-9]{64}$/.test(mark.sha256))),
    'Marcador NOAA inválido.');
    if (expected) assert.deepEqual(mark, { observedAt: observation.observedAt, sha256: expected }, 'Marcador diverge da observação.');
  }
  const original = ({ sameHashAsPrevious, ...record }) => record;
  assert.deepEqual(original(report.sources.tomsk), snapshot.spectrograms.tomsk, 'Origem Tomsk divergente.');
  assert.deepEqual(report.sources.bgs.map(original), snapshot.spectrograms.bgs, 'Origem BGS divergente.');
  await verifyImages(join(folder, 'edition'), snapshot);
  return report;
}

async function baseline(root, date) {
  const dates = (await readdir(root, { withFileTypes: true }))
    .filter(entry => entry.isDirectory() && datePattern.test(entry.name) && entry.name < date)
    .map(entry => entry.name).sort().reverse();
  if (dates.length) {
    const last = await readDailyCandidate(join(root, dates[0]));
    assert.ok(last, 'Slot anterior sem relatório verificado.');
    return {
      editionId: last.editionId, watermarks: last.watermarks,
      spectrograms: { tomsk: last.sources.tomsk, bgs: last.sources.bgs },
    };
  }
  const archive = new URL('../../server/assets/cards/', import.meta.url);
  const { id } = await json(new URL('latest.json', archive));
  assert.match(id, /^[a-f0-9]{24}$/);
  const snapshot = await json(new URL(`${id}/manifest.json`, archive));
  assertPublicEdition(snapshot);
  return {
    editionId: id, spectrograms: snapshot.spectrograms,
    watermarks: Object.fromEntries(sourceNames.map(source => [source, {
      observedAt: snapshot.data[source].observedAt, sha256: observationIdentity(source, snapshot.data[source]),
    }])),
  };
}

function compareObservations(input, previous) {
  const watermarks = { ...previous.watermarks };
  let newObservation = false;
  for (const source of sourceNames) {
    const hash = input.observationHashes[source];
    if (!hash) continue;
    const observedAt = input.data[source].observedAt;
    const last = watermarks[source];
    if (last?.observedAt && observedAt <= last.observedAt) {
      if (observedAt < last.observedAt) input.issues.push(issue(source, 'observation_regressed'));
      else if (hash !== last.sha256) input.issues.push(issue(source, 'same_time_different_observation'));
      else input.issues.push(issue(source, 'observation_repeated', false));
      continue;
    }
    newObservation = true;
    watermarks[source] = { observedAt, sha256: hash };
  }
  return { newObservation, watermarks };
}

async function finishAttempt(root, report) {
  const folder = await mkdtemp(join(root, `attempt-${report.date}-`));
  await store(join(folder, 'report.json'), report);
  return { ...report, directory: folder };
}

export async function runDaily(options, { run = runScript, loadGraphics = loadSpectrograms } = {}) {
  const startedAt = new Date().toISOString();
  const fixedTime = options.asOf ? absolute(options.asOf) : null;
  assert.ok(!options.asOf || (fixedTime && options.samples), '--as-of requer amostras locais e horário com fuso.');
  const date = localDate(fixedTime ?? startedAt);
  const root = await privateArchive(options.archive);
  const destination = join(root, date);
  const report = {
    date, timezone: 'America/Sao_Paulo', startedAt, asOf: fixedTime ?? startedAt,
    input: options.samples ? 'captured_samples' : 'public_read_only',
    state: 'blocked', previousEditionId: null, editionId: null, sources: {}, issues: [], publication,
  };
  try {
    const existing = await readDailyCandidate(destination);
    if (existing) return { ...existing, reused: true, directory: destination };
  } catch (error) {
    report.issues.push(failure('archive', 'invalid_saved_slot', error));
    return await finishAttempt(root, report);
  }

  const temporary = await mkdtemp(join(root, `.work-${date}-`));
  try {
    let previous;
    try {
      previous = await baseline(root, date);
    } catch (error) {
      report.issues.push(failure('archive', 'invalid_previous_edition', error));
      return await finishAttempt(root, report);
    }
    report.previousEditionId = previous.editionId;
    const samples = options.samples ?? join(temporary, 'samples');
    if (!options.samples) {
      try {
        await run('./coletar.mjs', [samples]);
      } catch (error) {
        report.issues.push(failure('noaa', 'collection_failed', error));
        return await finishAttempt(root, report);
      }
      report.asOf = new Date().toISOString();
      if (localDate(report.asOf) !== date) {
        report.issues.push(issue('runner', 'local_date_changed'));
        return await finishAttempt(root, report);
      }
    }

    let newImages;
    try {
      const metadata = cardSpectrogramMetadata(await loadGraphics(samples, report.asOf));
      assertCardSpectrograms(metadata, report.asOf);
      const repeated = (image, last) => ({ ...image, sameHashAsPrevious: last?.sha256 === image.sha256 });
      report.sources.tomsk = repeated(metadata.tomsk, previous.spectrograms.tomsk);
      report.sources.bgs = metadata.bgs.map(image => repeated(image, previous.spectrograms.bgs.find(last => last.channel === image.channel)));
      newImages = [report.sources.tomsk, ...report.sources.bgs].some(image => !image.sameHashAsPrevious);
    } catch (error) {
      const waiting = error instanceof NotReady;
      if (waiting) report.state = 'waiting';
      report.issues.push(waiting ? issue(error.source, error.code) : failure('spectrograms', 'invalid_material', error));
      return await finishAttempt(root, report);
    }

    const input = await inspectNoaaSamples(samples, report.asOf);
    Object.assign(report.sources, input.sources);
    report.issues.push(...input.issues);
    if (report.issues.some(entry => entry.blocking)) return await finishAttempt(root, report);
    if (!Object.values(input.observationHashes).some(Boolean)) {
      report.issues.push(issue('noaa', 'no_verified_observation'));
      return await finishAttempt(root, report);
    }
    const previousIssueCount = input.issues.length;
    const progress = compareObservations(input, previous);
    report.issues.push(...input.issues.slice(previousIssueCount));
    if (report.issues.some(entry => entry.blocking)) return await finishAttempt(root, report);
    if (!progress.newObservation && !newImages) {
      report.state = 'unchanged';
      return await finishAttempt(root, report);
    }

    const rendered = join(temporary, 'rendered');
    let snapshot, edition, stage = 'render';
    try {
      await run('./gerar.mjs', [samples, rendered, '--release', `--as-of=${report.asOf}`]);
      const { id } = await json(join(rendered, 'latest.json'));
      assert.match(id, /^[a-f0-9]{24}$/);
      edition = join(rendered, id);
      await run('./gerar-compartilhamento.mjs', [edition, samples]);
      stage = 'integrity';
      snapshot = await json(join(edition, 'manifest.json'));
      assert.equal(snapshot.id, id);
      assert.equal(snapshot.generatedAt, report.asOf);
      assertPublicEdition(snapshot);
      for (const source of sourceNames) assert.deepEqual(snapshot.data[source], input.data[source]);
      await verifyImages(edition, snapshot);
    } catch (error) {
      report.issues.push(failure(stage, stage === 'render' ? 'render_failed' : 'invalid_artifacts', error));
      return await finishAttempt(root, report);
    }

    const slot = join(temporary, 'slot');
    await mkdir(slot, { mode: 0o700 });
    const workEdition = join(slot, 'edition');
    await rename(edition, workEdition);
    const assets = Object.fromEntries(Object.entries(snapshot.assets).map(([kind, asset]) => [kind, privateAsset(asset)]));
    const sharingImages = snapshot.sharingImages.map(privateAsset);
    await store(join(workEdition, 'preview.json'), {
      ...snapshot, canonical: undefined, localPreview: true, sources: Object.values(input.sources), assets, sharingImages,
    });
    await unlink(join(workEdition, 'manifest.json'));
    Object.assign(report, {
      state: 'candidate', editionId: snapshot.id, watermarks: progress.watermarks,
      assets: { ...assets, share: sharingImages[0] },
    });
    await store(join(slot, 'report.json'), report);
    try {
      await rename(slot, destination);
    } catch (error) {
      if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
      const winner = await readDailyCandidate(destination);
      assert.ok(winner);
      return { ...winner, reused: true, directory: destination };
    }
    return { ...report, reused: false, directory: destination };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && process.argv[1] !== '-' && await realpath(fileURLToPath(import.meta.url)) === await realpath(process.argv[1])) {
  const { values } = parseArgs({
    options: { archive: { type: 'string' }, samples: { type: 'string' }, 'as-of': { type: 'string' } },
  });
  assert.ok(values.archive, 'Uso: npm run card:daily -- --archive=/pasta-privada [--samples=/amostras] [--as-of=ISO]');
  const report = await runDaily({
    archive: resolve(values.archive),
    samples: values.samples && resolve(values.samples), asOf: values['as-of'],
  });
  console.log(JSON.stringify(report, null, 2));
  for (const { source, code, blocking, detail } of report.issues) {
    if (blocking) console.error(`CARTÃO ${report.state === 'waiting' ? 'EM ESPERA' : 'RECUSADO'} · ${source} · ${code}${detail ? `\n${detail}` : ''}`);
  }
  // 3 = the day's BGS image or Tomsk reading is still missing: worth trying again later.
  if (report.state === 'waiting') process.exitCode = 3;
  if (report.state === 'blocked') process.exitCode = 2;
}
