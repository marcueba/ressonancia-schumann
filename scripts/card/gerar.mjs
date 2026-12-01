import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import puppeteer from 'puppeteer-core';
import { dimensions, domain, loadSamples, resolveData, sha256, validatePng } from './dados.mjs';
import { renderCard } from './template.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const [samplesPath, archivePath] = process.argv.slice(2);
if (!samplesPath || !archivePath) throw new Error('Informe a pasta das amostras e a pasta de saída.');
const output = resolve(archivePath);
const sourceDirectory = resolve(samplesPath);
const currentTime = new Date().toISOString();
const css = await readFile(join(root, 'cartao.css'), 'utf8');
const templateSource = await readFile(join(root, 'template.mjs'), 'utf8');
const samples = await loadSamples(sourceDirectory);
const data = resolveData(samples, currentTime);
const id = sha256(JSON.stringify({ version: 1, css, templateSource, data })).slice(0, 24);
const path = join(output, id);
await mkdir(output, { recursive: true });

async function updateLatest() {
  const pointer = join(output, `latest-${process.pid}.json`);
  await writeFile(pointer, JSON.stringify({ id }) + '\n');
  await rename(pointer, join(output, 'latest.json'));
}

let existing;
try {
  existing = JSON.parse(await readFile(join(path, 'manifest.json'), 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
if (existing) {
  for (const [variant, [width, height, file]] of Object.entries(dimensions)) {
    const bytes = await readFile(join(path, file));
    validatePng(bytes, width, height);
    if (sha256(bytes) !== existing.assets[variant].sha256) throw new Error(`Cópia diverge do manifesto: ${file}`);
  }
  await updateLatest();
  console.log(JSON.stringify({ id, reused: true, generatedAt: existing.generatedAt }));
} else {
  const stage = await mkdtemp(join(output, '.render-'));
  const started = performance.now();
  let browser;
  try {
    const chromePath = process.env.CHROME_PATH;
    const chromium = process.platform === 'linux' && !chromePath ? (await import('@sparticuz/chromium')).default : null;
    browser = await puppeteer.launch({
      executablePath: chromePath || (chromium ? await chromium.executablePath() :
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
      headless: chromium ? 'shell' : true,
      args: [...(chromium?.args ?? []), '--disable-background-networking'],
    });
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', request => {
      void (request.url().startsWith('data:') || request.url() === 'about:blank' ? request.continue() : request.abort()).catch(() => {});
    });
    const canonical = `https://${domain}/cartao/${id}`;
    const assets = {};
    const renderChecks = {};
    for (const [format, [width, height, file]] of Object.entries(dimensions)) {
      await page.setViewport({ width, height, deviceScaleFactor: 1 });
      const content = renderCard({ data, generatedAt: currentTime, css, format });
      await page.setContent(content, { waitUntil: 'load' });
      const check = await page.evaluate(async () => {
        await document.fonts.ready;
        const card = document.querySelector('.poster');
        const img = document.querySelector('img,picture,video,canvas,svg,iframe');
        const rootBox = card.getBoundingClientRect();
        const outOfBounds = [...card.querySelectorAll('h1,h2,p,footer strong,.station,.metric,.timing')]
          .filter(el => {
            const r = el.getBoundingClientRect();
            return r.right > rootBox.right || r.bottom > rootBox.bottom ||
              el.scrollWidth > el.clientWidth + 1 ||
              // Glyph metrics may extend beyond their line box; check clipping at the containing panels.
              (el.matches('section,.timing') && el.scrollHeight > el.clientHeight + 1);
          }).map(el => ({text:el.textContent.trim(),box:el.getBoundingClientRect().toJSON(),
            scroll:[el.scrollWidth,el.scrollHeight],client:[el.clientWidth,el.clientHeight],
            font:getComputedStyle(el).fontFamily,line:getComputedStyle(el).lineHeight}));
        const sections = [...card.querySelectorAll('.masthead,.station,.metric,footer')];
        const overlap = sections.flatMap((section, index) => sections.slice(index+1).flatMap(other => {
          const a = section.getBoundingClientRect(), b = other.getBoundingClientRect();
          const shared = Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
            Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
          return shared ? [[section.className || section.tagName, other.className || other.tagName]] : [];
        }));
        return {
          overlap,
          dimensions: [card.clientWidth, card.clientHeight],
          overflow: card.scrollWidth > card.clientWidth || card.scrollHeight > card.clientHeight,
          outOfBounds,
          containsEmbeddedImage: Boolean(img),
        };
      });
      if (check.overflow || check.outOfBounds.length || check.overlap.length || check.containsEmbeddedImage) {
        throw new Error(`Layout ${format} não coube: ${JSON.stringify(check)}`);
      }
      const bytes = Buffer.from(await page.screenshot({ type: 'png' }));
      validatePng(bytes, width, height);
      await writeFile(join(stage, file), bytes);
      assets[format] = { width, height, publicUrl: `${canonical}/${file}`, sha256: sha256(bytes), bytes: bytes.length };
      renderChecks[format] = check;
    }
    const snapshot = {
      id, generatedAt: currentTime, timezone: 'America/Sao_Paulo', canonical, assets, data,
      sources: samples.manifest, renderChecks, generationMilliseconds: Math.round(performance.now() - started),
    };
    await writeFile(join(stage, 'manifest.json'), JSON.stringify(snapshot, null, 2) + '\n');
    await rename(stage, path);
    await updateLatest();
    console.log(JSON.stringify({ id, reused: false, generatedAt: currentTime, renderChecks, assets, milliseconds: snapshot.generationMilliseconds }, null, 2));
  } finally {
    if (browser) await browser.close();
    await rm(stage, { recursive: true, force: true });
  }
}
