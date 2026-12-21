import assert from 'node:assert/strict';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { loadSpectrograms } from './edicao-do-dia.mjs';
import { assertFont, fontFace } from './fonte.mjs';
import { assertPublicEdition } from './spectrograms.mjs';
import { renderShareImage, shareAsset, shareFilename, shareSize } from './share-image.mjs';

const [edition, samples] = process.argv.slice(2);
if (!edition || !samples) {
  throw new Error('Uso: node scripts/card/gerar-compartilhamento.mjs <pasta-da-edição> <amostras>');
}
const manifestPath = join(edition, 'manifest.json');
const snapshot = JSON.parse(await readFile(manifestPath, 'utf8'));
assertPublicEdition(snapshot);
const { tomsk } = await loadSpectrograms(samples, snapshot.generatedAt);
assert.equal(tomsk.sha256, snapshot.spectrograms?.tomsk?.sha256, 'Tomsk diverge da edição aprovada.');

const chromePath = process.env.CHROME_PATH;
const chromium = process.platform === 'linux' && !chromePath ? (await import('@sparticuz/chromium')).default : null;
const browser = await puppeteer.launch({
  executablePath: chromePath || (chromium ? await chromium.executablePath() :
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
  headless: chromium ? 'shell' : true,
  args: [...(chromium?.args ?? []), '--disable-background-networking'],
});
let bytes;
try {
  const page = await browser.newPage();
  await page.setViewport({ ...shareSize, deviceScaleFactor: 1 });
  await page.setRequestInterception(true);
  page.on('request', request => {
    void (request.url().startsWith('data:') || request.url() === 'about:blank' ? request.continue() : request.abort()).catch(() => {});
  });
  await page.setContent(renderShareImage(tomsk, fontFace), { waitUntil: 'load' });
  await assertFont(page);
  await page.evaluate(async () => {
    await document.fonts.ready;
    const image = document.querySelector('img');
    await image.decode();
    const box = image.getBoundingClientRect();
    if (image.naturalWidth !== 1540 || image.naturalHeight !== 460 ||
        Math.abs(box.height - box.width * 460 / 1540) > 1 ||
        getComputedStyle(image).objectFit !== 'contain' ||
        document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight ||
        [...document.querySelectorAll('h1,p,img,figcaption')].some(element => {
          const rect = element.getBoundingClientRect();
          return rect.top < 0 || rect.left < 0 || rect.bottom > innerHeight || rect.right > innerWidth ||
            element.scrollWidth > element.clientWidth + 1;
        })) {
      throw new Error('A composição Open Graph não preservou a imagem inteira ou o texto excedeu a área.');
    }
  });
  bytes = Buffer.from(await page.screenshot({ type: 'jpeg', quality: 94 }));
} finally {
  await browser.close();
}
const asset = shareAsset(snapshot, bytes);
const filename = shareFilename(asset.sha256);
const images = snapshot.sharingImages ?? [];
if (images.at(-1)?.sha256 !== asset.sha256) {
  const output = join(edition, filename);
  try {
    await writeFile(output, bytes, { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    assert.deepEqual(await readFile(output), bytes, 'A URL já pertence a outra imagem.');
  }
  snapshot.sharingImages = [...images.filter(image => image.sha256 !== asset.sha256), asset];
  const pending = `${manifestPath}.${process.pid}`;
  await writeFile(pending, JSON.stringify(snapshot, null, 2) + '\n');
  await rename(pending, manifestPath);
}
console.log(JSON.stringify({ edition: snapshot.id, filename, ...asset }, null, 2));
