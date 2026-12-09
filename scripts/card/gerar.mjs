import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve, sep } from 'node:path';
import puppeteer from 'puppeteer-core';
import { dimensions, domain, loadSamples, resolveData, sha256, validatePng } from './dados.mjs';
import { renderCard } from './template.mjs';
import { assertCardSpectrograms, assertPublicEdition, cardSpectrogramMetadata, loadSpectrograms } from './spectrograms.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const [samplesPath, archivePath, mode, tomskDirectory, ...extra] = process.argv.slice(2);
const asOf = extra[0]?.startsWith('--as-of=') ? extra[0].slice('--as-of='.length) : undefined;
if (!samplesPath || !archivePath || (mode && mode !== '--preview' && mode !== '--release') ||
    (mode === '--release' && !tomskDirectory) || extra.length > 1 ||
    (extra.length === 1 && (mode !== '--release' || !asOf))) {
  throw new Error('Uso: card:generate <amostras> <saída> [--preview [captura-local-tomsk] | --release <captura-tomsk>]');
}
const localPreview = mode === '--preview';
const release = mode === '--release';
const output = resolve(archivePath);
const worktree = await realpath(join(root, '..', '..'));
function rejectWorktree(directory) {
  if ((localPreview || asOf) && (directory === worktree || directory.startsWith(worktree + sep))) {
    throw new Error('A prévia local deve ficar fora da worktree e de dist.');
  }
}
rejectWorktree(output);
if (localPreview || asOf) rejectWorktree(await realpath(dirname(output)));
await mkdir(output, { recursive: true });
rejectWorktree(await realpath(output));
const sourceDirectory = resolve(samplesPath);
const currentTime = asOf ?? new Date().toISOString();
const css = await readFile(join(root, 'cartao.css'), 'utf8');
const templateSource = await readFile(join(root, 'template.mjs'), 'utf8');
const samples = await loadSamples(sourceDirectory);
const data = resolveData(samples, currentTime);
const spectrograms = mode ? await loadSpectrograms(tomskDirectory) : undefined;
const provenance = spectrograms && cardSpectrogramMetadata(spectrograms);
if (release) assertCardSpectrograms(provenance);
if (spectrograms?.tomsk) data.tomsk = { presentation: 'spectrogram', sourceUrl: spectrograms.tomsk.sourceUrl };
const digest = sha256(JSON.stringify({ version: 2, mode, css, templateSource, data, provenance })).slice(0, 24);
const id = localPreview ? `previa-local-${digest}` : digest;
const path = join(output, id);
const manifestFile = localPreview ? 'preview.json' : 'manifest.json';

async function updateLatest() {
  if (localPreview) return;
  const pointer = join(output, `latest-${process.pid}.json`);
  await writeFile(pointer, JSON.stringify({ id }) + '\n');
  await rename(pointer, join(output, 'latest.json'));
}

let existing;
try {
  existing = JSON.parse(await readFile(join(path, manifestFile), 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
if (existing) {
  if (!localPreview) assertPublicEdition(existing);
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
    const canonical = localPreview ? undefined : `https://${domain}/cartao/${id}`;
    const assets = {};
    const renderChecks = {};
    for (const [format, [width, height, file]] of Object.entries(dimensions)) {
      await page.setViewport({ width, height, deviceScaleFactor: 1 });
      const content = renderCard({ data, generatedAt: currentTime, css, format, spectrograms, localPreview });
      await page.setContent(content, { waitUntil: 'load' });
      if (spectrograms) await page.$$eval('.spectrograms img', images => Promise.all(images.map(img => img.decode())));
      const check = await page.evaluate(async () => {
        await document.fonts.ready;
        const card = document.querySelector('.poster');
        const rootBox = card.getBoundingClientRect();
        const outOfBounds = [...card.querySelectorAll('h1,h2,p,footer strong,.station,.metric,.timing,figcaption,.edition-label')]
          .filter(el => {
            const r = el.getBoundingClientRect();
            return r.right > rootBox.right || r.bottom > rootBox.bottom ||
              el.scrollWidth > el.clientWidth + 1 ||
              // Glyph metrics may extend beyond their line box; check clipping at the containing panels.
              (el.matches('section,.timing') && el.scrollHeight > el.clientHeight + 1);
          }).map(el => ({text:el.textContent.trim(),box:el.getBoundingClientRect().toJSON(),
            scroll:[el.scrollWidth,el.scrollHeight],client:[el.clientWidth,el.clientHeight],
            font:getComputedStyle(el).fontFamily,line:getComputedStyle(el).lineHeight}));
        const sections = [...card.querySelectorAll('.masthead,.spectrograms,.metric,footer, main > .station')];
        const overlap = sections.flatMap((section, index) => sections.slice(index+1).flatMap(other => {
          const a = section.getBoundingClientRect(), b = other.getBoundingClientRect();
          const shared = Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
            Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
          return shared ? [[section.className || section.tagName, other.className || other.tagName]] : [];
        }));
        const images = [...card.querySelectorAll('img')].map(img => {
          const box = img.getBoundingClientRect();
          const scale = Math.min(box.width / img.naturalWidth, box.height / img.naturalHeight);
          return {
            sha256: img.dataset.original, natural: [img.naturalWidth, img.naturalHeight],
            visible: [Math.round(img.naturalWidth * scale), Math.round(img.naturalHeight * scale)],
            valid: img.src.startsWith('data:image/jpeg;base64,') && img.naturalWidth > 0 && scale > 0 &&
              getComputedStyle(img).objectFit === 'contain' && box.left >= rootBox.left && box.top >= rootBox.top &&
              box.right <= rootBox.right && box.bottom <= rootBox.bottom,
          };
        });
        return {
          overlap,
          dimensions: [card.clientWidth, card.clientHeight],
          overflow: card.scrollWidth > card.clientWidth || card.scrollHeight > card.clientHeight,
          outOfBounds,
          images,
          unexpectedMedia: Boolean(card.querySelector('picture,video,canvas,svg,iframe')),
        };
      });
      const expected = spectrograms ? [spectrograms.tomsk, ...spectrograms.bgs].filter(Boolean).map(image => image.sha256) : [];
      if (check.overflow || check.outOfBounds.length || check.overlap.length || check.unexpectedMedia ||
          check.images.length !== expected.length || check.images.some((image, i) => !image.valid || image.sha256 !== expected[i])) {
        throw new Error(`Layout ${format} não coube: ${JSON.stringify(check)}`);
      }
      const bytes = Buffer.from(await page.screenshot({ type: 'png' }));
      validatePng(bytes, width, height);
      await writeFile(join(stage, file), bytes);
      assets[format] = { width, height, ...(canonical && { publicUrl: `${canonical}/${file}` }), sha256: sha256(bytes), bytes: bytes.length };
      renderChecks[format] = check;
    }
    const snapshot = {
      id, generatedAt: currentTime, timezone: 'America/Sao_Paulo', canonical, assets, data,
      ...(localPreview && { localPreview }), ...(spectrograms && { spectrograms: provenance }),
      sources: samples.manifest, renderChecks, generationMilliseconds: Math.round(performance.now() - started),
    };
    if (!localPreview) assertPublicEdition(snapshot);
    await writeFile(join(stage, manifestFile), JSON.stringify(snapshot, null, 2) + '\n');
    await rename(stage, path);
    await updateLatest();
    console.log(JSON.stringify({ id, reused: false, generatedAt: currentTime, renderChecks, assets, milliseconds: snapshot.generationMilliseconds }, null, 2));
  } finally {
    if (browser) await browser.close();
    await rm(stage, { recursive: true, force: true });
  }
}
