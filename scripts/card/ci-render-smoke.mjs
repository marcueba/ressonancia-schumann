import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import puppeteer from 'puppeteer-core';
import { dimensions, resolveData, sha256, tomskCredit, validatePng } from './dados.mjs';
import { renderShareImage, shareAsset, shareSize } from './share-image.mjs';
import { renderCard } from './template.mjs';
import { assertFont, cardCss as css, fontFace } from './fonte.mjs';

// Flat JPEGs exercise decoding and layout without transferring any scientific image.
function blankImage(width, height) {
  const { data } = jpeg.encode({ width, height, data: Buffer.alloc(width * height * 4, 48) }, 85);
  return { src: `data:image/jpeg;base64,${data.toString('base64')}`, sha256: sha256(data) };
}

async function renderInChromium(render) {
  const startedAt = performance.now();
  const chromePath = process.env.CHROME_PATH;
  const chromium = process.platform === 'linux' && !chromePath ? (await import('@sparticuz/chromium')).default : null;
  const browser = await puppeteer.launch({
    executablePath: chromePath || (chromium ? await chromium.executablePath() :
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
    headless: chromium ? 'shell' : true,
    args: [...(chromium?.args ?? []), '--disable-background-networking'],
  });
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', request => {
      const url = request.url();
      void (url.startsWith('data:') || url === 'about:blank' ? request.continue() : request.abort()).catch(() => {});
    });
    await render(page);
  } finally {
    await browser.close();
  }
  return Math.round(performance.now() - startedAt);
}

async function checkLayout(page, expectedImages) {
  const layout = await page.evaluate(async () => {
    await document.fonts.ready;
    const images = [...document.images];
    await Promise.all(images.map(image => image.decode()));
    return {
      overflow: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight,
      images: images.map(image => {
        const rect = image.getBoundingClientRect();
        return {
          natural: [image.naturalWidth, image.naturalHeight],
          contained: getComputedStyle(image).objectFit === 'contain' && rect.width > 0 && rect.height > 0 &&
            rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight,
        };
      }),
    };
  });
  assert.equal(layout.overflow, false);
  assert.deepEqual(layout.images, expectedImages.map(natural => ({ natural, contained: true })));
}

const generatedAt = '2026-12-10T10:00:00Z';
const data = resolveData({}, generatedAt);
const tomsk = { ...blankImage(1540, 460), axisLabel: '08 a 10/12/2026', credit: tomskCredit,
  observedAt: '2026-12-10T09:15:00Z', frequencies: { f1: 7.83, f2: 14.12, f3: 20.45 } };
const bgs = ['north', 'east'].map(channel => ({
  ...blankImage(700, 600),
  channel,
  observedPeriod: { date: '2026-12-09' },
  credit: 'British Geological Survey © UKRI 2026',
}));

const pngMilliseconds = await renderInChromium(async page => {
  for (const [format, [width, height]] of Object.entries(dimensions)) {
    await page.setViewport({ width, height, deviceScaleFactor: 1 });
    await page.setContent(renderCard({ data, generatedAt, css, format, spectrograms: { tomsk, bgs }, localPreview: true }));
    await assertFont(page);
    await checkLayout(page, [[1540, 460], [700, 600], [700, 600]]);
    const captions = await page.$$eval('figcaption', entries => entries.map(entry => entry.textContent));
    assert.ok(captions.some(caption => caption.includes('08 a 10/12/2026') && caption.includes(tomskCredit)));
    assert.equal(captions.filter(caption => caption.includes('09/12/2026')).length, 2);
    validatePng(Buffer.from(await page.screenshot({ type: 'png' })), width, height);
  }
});

const shareMilliseconds = await renderInChromium(async page => {
  await page.setViewport({ ...shareSize, deviceScaleFactor: 1 });
  await page.setContent(renderShareImage(tomsk, fontFace));
  await assertFont(page);
  await checkLayout(page, [[1540, 460]]);
  assert.equal(await page.$eval('figcaption span', caption => caption.textContent), '08 a 10/12/2026');
  const bytes = Buffer.from(await page.screenshot({ type: 'jpeg', quality: 94 }));
  shareAsset({ canonical: 'https://example.invalid/', spectrograms: { tomsk } }, bytes);
});

console.log(JSON.stringify({ pngMilliseconds, shareMilliseconds,
  formats: ['1080×1350 PNG', '1200×630 PNG', '1200×630 JPEG'], syntheticInputs: true, storedImages: false }));
