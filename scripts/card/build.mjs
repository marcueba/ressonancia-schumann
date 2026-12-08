import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { domain, dimensions, sha256, validatePng } from './dados.mjs';
import { assertPublicEdition } from './spectrograms.mjs';
import { shareAsset, shareFilename } from './share-image.mjs';
import { renderPage } from './template.mjs';

const source = fileURLToPath(new URL('../../server/assets/cards/', import.meta.url));
const output = fileURLToPath(new URL('../../dist/card-archive/', import.meta.url));
const { id: latest } = JSON.parse(await readFile(join(source, 'latest.json'), 'utf8'));
const editions = (await readdir(source, { withFileTypes: true })).filter(entry => entry.isDirectory());
assert.ok(editions.some(entry => entry.name === latest), 'A edição mais recente do cartão não existe.');

await rm(output, { recursive: true, force: true });
for (const { name: id } of editions) {
  assert.match(id, /^[0-9a-f]{24}$/);
  const edition = join(source, id);
  const snapshot = JSON.parse(await readFile(join(edition, 'manifest.json'), 'utf8'));
  assertPublicEdition(snapshot);
  assert.equal(snapshot.id, id);
  assert.equal(snapshot.canonical, `https://${domain}/cartao/${id}`);
  const destination = join(output, id);
  await mkdir(destination, { recursive: true });

  for (const [variant, [width, height, file]] of Object.entries(dimensions)) {
    const bytes = await readFile(join(edition, file));
    validatePng(bytes, width, height);
    assert.deepEqual(snapshot.assets[variant], {
      width, height, bytes: bytes.length, sha256: sha256(bytes), publicUrl: `${snapshot.canonical}/${file}`,
    }, `Artefato divergente do manifesto: ${id}/${file}`);
    await writeFile(join(destination, file), bytes);
  }
  const sharingFiles = new Set();
  for (const asset of snapshot.sharingImages ?? []) {
    const file = shareFilename(asset.sha256);
    assert.ok(!sharingFiles.has(file), `Imagem de compartilhamento repetida: ${file}`);
    const bytes = await readFile(join(edition, file));
    assert.deepEqual(asset, shareAsset(snapshot, bytes), `Miniatura divergente do manifesto: ${file}`);
    await writeFile(join(destination, file), bytes);
    sharingFiles.add(file);
  }
  await writeFile(join(destination, 'index.html'), renderPage(snapshot));
}
await copyFile(new URL('./copy-link.js', import.meta.url), join(output, 'copy-link.js'));
await writeFile(join(output, 'latest.json'), JSON.stringify({ id: latest }) + '\n');
console.log(`Cartão: ${editions.length} edição(ões) verificada(s), versão atual ${latest}.`);
