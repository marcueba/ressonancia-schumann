import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { dailyOrigins, domain, origins, sha256 } from './dados.mjs';

const output = process.argv[2];
if (!output) throw new Error('Indique uma nova pasta de amostras, por exemplo fontes-novas.');
const destination = isAbsolute(output) ? output : resolve(output);
const stage = await mkdtemp(join(dirname(destination), '.coleta-'));

async function capture(file, url) {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(18_000), redirect: 'error',
    });
    const { status } = response;
    const contentType = response.headers.get('content-type') ?? '';
    const fetchedAt = new Date().toISOString();
    const base = { file, url, status, contentType, fetchedAt, etag: response.headers.get('etag') };
    if (!response.ok) {
      await response.body?.cancel();
      return base;
    }
    // Bound what can enter the local snapshot even when the upstream has no Content-Length.
    const limit = 2_000_000;
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > limit) throw new Error('Resposta acima do limite do protótipo.');
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    await writeFile(join(stage, file), bytes);
    return { ...base, size, sha256: sha256(bytes) };
  } catch (error) {
    // Source failures are captured as missing data and not filled from other timestamps.
    return { file, url, status: null, fetchedAt: new Date().toISOString(), error: error.message };
  }
}

try {
  const manifest = await Promise.all(Object.entries({ ...origins, ...dailyOrigins }).map(([file, url]) => capture(file, url)));
  if (manifest.find(entry => entry.file === 'bgs.json').status === 200) {
    const { channels } = JSON.parse(await readFile(join(stage, 'bgs.json'), 'utf8'));
    for (const channel of ['north', 'east']) {
      const path = channels?.[channel]?.imageUrl;
      if (!new RegExp(`^/api/bgs/spectrograms/${channel}/[a-f0-9]{64}\\.jpg$`).test(path ?? '')) continue;
      manifest.push(await capture(`bgs-${channel}.jpg`, `https://${domain}${path}`));
    }
  }
  await writeFile(join(stage, 'coleta.json'), JSON.stringify(manifest, null, 2) + '\n');
  await rename(stage, destination);
  console.log(manifest.map(r => [r.file, r.status, r.size ?? 0, r.error ?? '']));
} finally {
  await rm(stage, { recursive: true, force: true });
}
