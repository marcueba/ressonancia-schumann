// Prévia LOCAL do layout do cartão vertical, só para comparar tamanhos.
// Uso: node scripts/card/preview-layout.mjs <css> <tomsk.jpg> <saida.png>
// Não grava nada no arquivo de cartões nem acessa a rede.
import { readFile, writeFile } from 'node:fs/promises';
import puppeteer from 'puppeteer-core';
import { resolveData, sha256, tomskCredit } from './dados.mjs';
import { renderCard } from './template.mjs';

const [cssPath, tomskPath, output] = process.argv.slice(2);
const dataUri = bytes => `data:image/jpeg;base64,${bytes.toString('base64')}`;
const tomskBytes = await readFile(tomskPath);
const bgsDir = new URL('../../server/assets/bgs/', import.meta.url);
const bgs = await Promise.all([['north', 'north-channel1.jpg'], ['east', 'east-channel2.jpg']].map(async ([channel, file]) => {
  const bytes = await readFile(new URL(file, bgsDir));
  return { src: dataUri(bytes), sha256: sha256(bytes), channel, observedPeriod: { date: '2026-12-20' }, credit: 'British Geological Survey © UKRI 2026' };
}));
const generatedAt = '2026-12-20T10:00:00Z';
const html = renderCard({
  data: resolveData({}, generatedAt), generatedAt, css: await readFile(cssPath, 'utf8'), format: 'vertical', localPreview: true,
  spectrograms: { tomsk: { src: dataUri(tomskBytes), sha256: sha256(tomskBytes), axisLabel: 'prévia', credit: tomskCredit,
    observedAt: generatedAt, frequencies: { f1: 7.8, f2: 14.1, f3: 20.2 } }, bgs },
});
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1080, height: 1350 });
  await page.setContent(html, { waitUntil: 'load' });
  const sizes = await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(image => image.decode()));
    const visible = image => {
      const r = image.getBoundingClientRect();
      const scale = Math.min(r.width / image.naturalWidth, r.height / image.naturalHeight);
      return { box: [Math.round(r.width), Math.round(r.height)], drawn: [Math.round(image.naturalWidth * scale), Math.round(image.naturalHeight * scale)] };
    };
    return { overflow: document.documentElement.scrollHeight > innerHeight, tomsk: visible(document.querySelector('.tomsk img')), bgs: [...document.querySelectorAll('.bgs-channel img')].map(visible) };
  });
  await writeFile(output, await page.screenshot({ type: 'png' }));
  console.log(JSON.stringify(sizes));
} finally {
  await browser.close();
}
