import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const [commit, ...args] = process.argv.slice(2);
const checkOnly = args.length === 0;
const exportLocal = args.length === 3 && args[0] === '--rights-confirmed' &&
  args[1] === '--output' && isAbsolute(args[2]);
assert.ok(/^[a-f0-9]{40}$/.test(commit ?? '') && (checkOnly || exportLocal),
  'Uso: node scripts/card/export-private-pilot.mjs <SHA completo> [--rights-confirmed --output /caminho/privado/piloto.tar]');

const git = (...command) => execFileSync('git', ['-C', repo, ...command], { maxBuffer: 8_000_000 });
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const blob = path => git('show', `${commit}:${path}`);
const json = path => JSON.parse(blob(path));
assert.equal(git('cat-file', '-t', commit).toString().trim(), 'commit');

const bgs = 'server/assets/bgs';
const cards = 'server/assets/cards';
const { id } = json(`${cards}/latest.json`);
assert.match(id, /^[a-f0-9]{24}$/);
const baseline = `${cards}/${id}/manifest.json`;
const edition = json(baseline);
assert.equal(edition.id, id);
const catalog = json(`${bgs}/manifest.json`);
const images = { north: 'north-channel1.jpg', east: 'east-channel2.jpg' };
for (const [channel, filename] of Object.entries(images)) {
  const archived = catalog.images.find(entry => entry.channel === channel);
  const reviewed = edition.spectrograms.bgs.find(entry => entry.channel === channel);
  assert.equal(archived.file, filename);
  assert.equal(sha256(blob(`${bgs}/${filename}`)), archived.sha256, 'JPEG BGS divergente do manifesto.');
  assert.deepEqual(
    [archived.sha256, archived.observedPeriod.date, archived.credit],
    [reviewed.sha256, reviewed.observedDate, reviewed.credit],
    'Proveniência BGS divergente da edição de referência.',
  );
}

const paths = [
  '.github/workflows/card-private-pilot.yml',
  'bun.lock',
  'package.json',
  ...[
    'cartao.css', 'coletar.mjs', 'dados.mjs', 'daily-inputs.mjs', 'daily.mjs',
    'gerar-compartilhamento.mjs', 'gerar.mjs', 'private-pilot.mjs',
    'share-image.mjs', 'spectrograms.mjs', 'template.mjs',
  ].map(file => `scripts/card/${file}`),
  ...Object.values(images).map(file => `${bgs}/${file}`),
  `${bgs}/manifest.json`,
  `${cards}/latest.json`,
  baseline,
].sort();
const entries = git('ls-tree', '-r', '-z', commit, '--', ...paths).toString().split('\0').filter(Boolean);
const names = entries.map(entry => {
  const match = /^100(?:644|755) blob [a-f0-9]{40}\t(.+)$/.exec(entry);
  assert.ok(match, 'O snapshot aceita somente arquivos Git regulares.');
  return match[1];
});
assert.deepEqual(names.sort(), paths);

const archive = git('-c', 'tar.umask=0022', 'archive', '--format=tar', commit, '--', ...paths);
const tarNames = execFileSync('tar', ['-tf', '-'], { input: archive, encoding: 'utf8' })
  .split('\n').filter(name => name && !name.endsWith('/'));
assert.deepEqual(tarNames.sort(), paths);

if (exportLocal) {
  const output = resolve(args[2]);
  const outputDirectory = realpathSync(dirname(output));
  let directory = outputDirectory;
  while (true) {
    assert.ok(!existsSync(join(directory, '.git')), 'O arquivo deve ficar fora de qualquer checkout Git.');
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  writeFileSync(join(outputDirectory, basename(output)), archive, { flag: 'wx', mode: 0o600 });
}

console.log(JSON.stringify({ commit, sha256: sha256(archive), bytes: archive.length, files: paths, exported: exportLocal }, null, 2));
