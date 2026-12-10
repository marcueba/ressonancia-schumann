import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import { localDate, sha256 } from './dados.mjs';

export const shareSize = { width: 1200, height: 630 };
export const shareDescription = 'Espectrogramas da Terra, atividade solar e geomagnética. Explore os dados no Observatório SCHUMANN.';
export const shareAlt = 'Espectrograma histórico de Tomsk, atribuído ao SOS-70, no Observatório Ressonância Schumann.';
const heading = 'RESSONÂNCIA SCHUMANN';
const subtitle = 'Monitoramento Diário da Terra';

export function shareTitle(generatedAt) {
  const date = localDate(generatedAt).split('-').reverse().join('/');
  return `${heading} | ${date}`;
}

export function shareFilename(hash) {
  assert.match(hash, /^[a-f0-9]{64}$/);
  return `og-${hash.slice(0, 24)}.jpg`;
}

export function shareAsset(snapshot, bytes) {
  const { width, height } = jpeg.decode(bytes, {
    useTArray: true, tolerantDecoding: false, maxResolutionInMP: 1, maxMemoryUsageInMB: 16,
  });
  assert.deepEqual({ width, height }, shareSize, 'A imagem Open Graph precisa ter 1200 × 630 px.');
  const sourceSha256 = snapshot.spectrograms?.tomsk?.sha256;
  assert.match(sourceSha256, /^[a-f0-9]{64}$/, 'A miniatura requer um espectrograma Tomsk verificado.');
  const hash = sha256(bytes);
  return { ...shareSize, bytes: bytes.length, sha256: hash,
    sourceSha256, publicUrl: `${snapshot.canonical}/${shareFilename(hash)}` };
}

export function renderShareImage(tomsk, showArchivePeriod = false) {
  assert.match(tomsk.src, /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/);
  let archiveLabel = 'Imagem de arquivo';
  if (showArchivePeriod) {
    assert.match(tomsk.axisLabel, /^\d{1,2} a \d{1,2}\/\d{2}\/\d{4}$/);
    archiveLabel += ` · ${tomsk.axisLabel}`;
  }
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><style>
* { box-sizing: border-box; }
body { margin: 0; font-family: "Avenir Next", system-ui, sans-serif; color: #f2f8fb; }
main { width: 1200px; height: 630px; padding: 30px 36px 28px; display: grid; align-content: space-between;
  background: radial-gradient(ellipse at 100% 0, #193b45, transparent 60%), #081520; }
h1 { margin: 0; font-size: 74px; font-weight: 800; line-height: 1.03; letter-spacing: -.018em; }
p { margin: 4px 0 0; color: #7bd9cf; font-weight: 550; font-size: 39px; }
figure { margin: 0; }
img { display: block; width: 100%; height: auto; object-fit: contain; }
figcaption { display: flex; justify-content: space-between; align-items: baseline; gap: 24px; padding-top: 13px; }
figcaption strong { color: #7bd9cf; font-size: 43px; font-weight: 750; }
figcaption span { color: #acc3d2; font-size: 32px; }
</style><main>
<header><h1>${heading}</h1><p>${subtitle}</p></header>
<figure><img src="${tomsk.src}" alt="Espectrograma de arquivo de Tomsk">
<figcaption><strong>Tomsk / SOS-70</strong><span>${archiveLabel}</span></figcaption></figure>
</main></html>`;
}
