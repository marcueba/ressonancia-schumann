// Isolated artifact verification: no production configuration or credentials.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { request } = require('node:http');
const { spawn } = require('node:child_process');
const puppeteer = require('puppeteer-core');
const root = path.join(__dirname, '..');
const evidence = process.env.VALIDATION_EVIDENCE_DIR ?? path.join(root, 'validation-evidence');
const publicRoot = path.join(root, 'dist', 'public');
const port = 19003;
const base = `http://127.0.0.1:${port}`;
const staticRoutes = ['/', '/atual', '/historico', '/estacoes', '/indice', '/geomagnetica', '/solar', '/metodologia',
  '/artigos', '/artigos/o-que-e-ressonancia-schumann', '/artigos/ressonancia-schumann-hoje',
  '/artigos/batimento-cardiaco-da-terra', '/404'];
const routes = ['/', '/indice', '/artigos', '/artigos/o-que-e-ressonancia-schumann',
  '/artigos/ressonancia-schumann-hoje', '/artigos/batimento-cardiaco-da-terra',
  '/historico', '/atual', '/nao-existe-recuperacao'];
const publicFiles = ['favicon.ico', 'favicon.svg', 'og-article-1.jpg', 'og-article-2.jpg', 'og-article-3.jpg',
  'og-image.jpg', 'og-image.png', 'og-image.svg', 'robots.txt', 'site.webmanifest', 'sitemap.xml'];
const manifest = require('../server/assets/bgs/manifest.json');
const { id: cardId } = require('../server/assets/cards/latest.json');
const cardPath = `/cartao/${cardId}`;
const cardManifest = JSON.parse(fs.readFileSync(path.join(root, 'server/assets/cards', cardId, 'manifest.json'), 'utf8'));

// node:http preserves the path passed to the loopback server verbatim.
function readArtifact(pathname, method = 'GET', headers = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, path: pathname, method, headers, signal: AbortSignal.timeout(5000) }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function checkHealthEndpoint() {
  // Liveness stays 200 whatever the data freshness; the body names any late source.
  const get = await readArtifact('/healthz', 'GET', { 'If-None-Match': '*' });
  const status = JSON.parse(get.body.toString('utf8')).status;
  assert.ok(['ok', 'atrasado'].includes(status), 'healthz status');
  for (const method of ['GET', 'HEAD']) {
    const response = method === 'GET' ? get : await readArtifact('/healthz', method, { 'If-None-Match': '*' });
    assert.equal(response.status, 200, method);
    assert.equal(response.headers['cache-control'], 'no-store', method);
    assert.equal(response.headers['content-type'], 'application/json; charset=utf-8', method);
    assert.equal(response.headers['x-content-type-options'], 'nosniff', method);
    if (method === 'HEAD') assert.equal(response.body.length, 0, method);
  }
  const dados = await readArtifact('/healthz/dados', 'GET');
  assert.ok([200, 503].includes(dados.status), 'healthz/dados status');
  console.log('GET and HEAD /healthz returned 200 JSON with no-store and external fetch blocked.');
}

async function checkPublicArtifact() {
  const builtNotFound = fs.readFileSync(path.join(publicRoot, '404.html'));
  const privatePaths = ['/server.cjs', '/server.cjs.map', '/%73erver.cjs', '/server.cjs%2emap',
    '/server.cjs?check=1', '/dist/server.cjs', '/dist/server.cjs.map', '/assets/server.cjs',
    '/%2e%2e/server.cjs', '/assets/%2e%2e/%2e%2e/server.cjs.map', '/%252e%252e/server.cjs',
    '/assets/server.cjs.map', '/.env', '/.env.example', '/package.json', '/bun.lock',
    '/vite.config.ts', '/server.ts', '/scripts/prerender.cjs', '/scripts/monitoramento/monitor.mjs',
    '/server/services/healthz.mjs', '/bgs-archive/manifest.json',
    ...manifest.images.map(image => '/bgs-archive/' + image.file),
    '/card-archive/latest.json', '/cartao/latest.json', '/scripts/card/gerar.mjs',
    `/card-archive/${cardId}/card.png`, `${cardPath}/manifest.json`, `${cardPath}/%6danifest.json`,
    `${cardPath}/og-000000000000000000000000.jpg`, `${cardPath}/index.html`, `${cardPath}/.env`, `${cardPath}/tomsk.jpg`, `${cardPath}/north-channel1.jpg`,
    `${cardPath}/east-channel2.jpg`, `/cartao/previa-local-${cardId}/card.png`, '/cartao/000000000000000000000000'];
  for (const method of ['GET', 'HEAD']) {
    for (const route of privatePaths) {
      const response = await readArtifact(route, method);
      assert.equal(response.status, 404, `${method} ${route}`);
      assert.match(response.headers['content-type'], /^text\/html\b/, `${method} ${route} must use the 404 page`);
      assert.ok(response.body.equals(method === 'GET' ? builtNotFound : Buffer.alloc(0)), `${method} ${route} response body`);
    }
  }
  console.log(`${privatePaths.length * 2} internal-path checks returned HTTP 404.`);

  const renderedFiles = staticRoutes.map(route => route === '/' ? 'index.html' : route.slice(1) + '.html');
  for (const [index, route] of staticRoutes.entries()) {
    const html = fs.readFileSync(path.join(publicRoot, renderedFiles[index]), 'utf8');
    const response = await readArtifact(route);
    assert.equal(response.status, route === '/404' ? 404 : 200, route);
    assert.match(response.headers['content-type'], /^text\/html\b/, route);
    assert.equal(response.body.toString('utf8'), html, route);
    if (route === '/404') assert.match(html, /<meta[^>]+name="robots"[^>]+content="[^"]*noindex/, route);
    else assert.ok(html.includes(`href="https://ressonanciaschumann.com${route}"`), route);
    const initialMain = html.match(/<main[\s>][\s\S]*?<\/main>/i)?.[0];
    assert.ok(initialMain, route);
    const h1Count = [...initialMain.matchAll(/<h1[\s>]/gi)].length;
    assert.equal(h1Count, 1, `${route} must have one prerendered main heading`);
    if (route === '/solar') assert.match(initialMain, /a atividade solar e o clima espacial influenciam/i, route);
    if (route === '/geomagnetica') assert.match(initialMain, /indicador global da atividade magnética da Terra/i, route);
    assert.doesNotMatch(initialMain, /role="alert"|dados (?:simulados|ilustrativos)|prerender_data_unavailable|falha ao consultar|não foi possível (?:consultar|atualizar)|espectrograma Tomsk temporariamente indisponível/i, route);
  }
  console.log('13 prerendered routes served with the expected status and no transient errors.');

  const home = fs.readFileSync(path.join(publicRoot, 'index.html'), 'utf8');
  const bundledAssets = [...new Set([...home.matchAll(/\b(?:src|href)="(\/assets\/[^"\s]+)"/g)].map(match => match[1]))];
  assert.ok(bundledAssets.some(route => route.endsWith('.js')), 'Expected a browser script in the Home');
  assert.ok(bundledAssets.some(route => route.endsWith('.css')), 'Expected a stylesheet in the Home');
  for (const route of [...bundledAssets, '/favicon.ico', '/favicon.svg', '/sitemap.xml']) {
    const response = await readArtifact(route);
    assert.equal(response.status, 200, route);
    assert.ok(response.body.equals(fs.readFileSync(path.join(publicRoot, route.slice(1)))), route);
  }

  const approvedFiles = new Set([...renderedFiles, ...publicFiles]);
  for (const entry of fs.readdirSync(publicRoot, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const file = path.relative(publicRoot, path.join(entry.parentPath, entry.name));
    const bundledFile = /^assets[/\\][A-Za-z0-9_-]+\.(?:js|css)$/.test(file);
    assert.ok(entry.isFile() && (approvedFiles.has(file) || bundledFile), `Unexpected file in public artifact: ${file}`);
  }
}

async function checkCardRoutes() {
  const sharing = cardManifest.sharingImages?.at(-1);
  const sharePath = sharing ? new URL(sharing.publicUrl).pathname : null;
  for (const method of ['GET', 'HEAD']) {
    const alias = await readArtifact('/cartao', method);
    assert.equal(alias.status, 302);
    assert.equal(alias.headers.location, cardPath);
    assert.equal(alias.headers['cache-control'], 'no-store');

    const page = await readArtifact(cardPath, method);
    assert.equal(page.status, 200);
    assert.equal(page.headers['cache-control'], 'no-store');
    assert.match(page.headers['content-type'], /^text\/html\b/);
    assert.match(page.headers['content-security-policy'], /script-src 'self';/);
    if (method === 'GET') {
      const html = page.body.toString('utf8');
      const shareUrl = sharing?.publicUrl ?? `https://ressonanciaschumann.com${cardPath}/og.png`;
      assert.equal(new URL(shareUrl).origin, 'https://ressonanciaschumann.com');
      assert.ok(html.includes(`property="og:image" content="${shareUrl}"`));
      assert.ok(html.includes(`name="twitter:image" content="${shareUrl}"`));
      assert.ok(html.includes(`property="og:url" content="https://ressonanciaschumann.com${cardPath}"`));
      assert.ok(html.includes(`href="${cardPath}/card.png?download=1"`));
      if (cardManifest.spectrograms) {
        assert.match(html, /(?:Tomsk · SOS-70|Tomsk State University, SOS-70)[\s\S]*Uso autorizado com atribuição/);
        assert.match(html, /British Geological Survey © UKRI 2026 · Uso não comercial/);
        assert.match(html, /NOAA\/SWPC/);
      }
      assert.doesNotMatch(html, /Pico de amplitude|Em validação|dados simulados|sos70\.ru\/provider\.php|data:image|PRÉVIA LOCAL/i);
    } else {
      assert.equal(page.body.length, 0);
    }
    for (const [variant, file, width, height] of [['vertical', 'card.png', 1080, 1350], ['og', 'og.png', 1200, 630]]) {
      const response = await readArtifact(`${cardPath}/${file}`, method);
      assert.equal(response.status, 200);
      assert.equal(response.headers['content-type'], 'image/png');
      assert.equal(response.headers['x-content-type-options'], 'nosniff');
      assert.equal(response.headers['cache-control'], 'public, max-age=31536000, immutable');
      if (method === 'GET') {
        assert.equal(response.body.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
        assert.equal(response.body.readUInt32BE(16), width);
        assert.equal(response.body.readUInt32BE(20), height);
        assert.equal(createHash('sha256').update(response.body).digest('hex'), cardManifest.assets[variant].sha256);
      } else {
        assert.equal(response.body.length, 0);
      }
    }
    if (sharePath) {
      assert.match(sharePath, /^\/cartao\/[a-f0-9]{24}\/og-[a-f0-9]{24}\.jpg$/);
      const preview = await readArtifact(sharePath, method);
      assert.equal(preview.status, 200);
      assert.equal(preview.headers['content-type'], 'image/jpeg');
      assert.equal(preview.headers['cache-control'], 'public, max-age=31536000, immutable');
      assert.equal(preview.headers['x-content-type-options'], 'nosniff');
      if (method === 'GET') {
        assert.equal(createHash('sha256').update(preview.body).digest('hex'), sharing.sha256);
      } else {
        assert.equal(preview.body.length, 0);
      }
    }
  }
  const download = await readArtifact(`${cardPath}/card.png?download=1`);
  assert.equal(download.status, 200);
  assert.equal(download.headers['cache-control'], 'no-store');
  assert.equal(download.headers['content-disposition'], `attachment; filename="schumann-${cardId}.png"`);
  assert.equal(createHash('sha256').update(download.body).digest('hex'), cardManifest.assets.vertical.sha256);
  console.log('Cartão e Open Graph validados: alias, HTTPS, GET/HEAD, PNGs, cache, CSP e download.');
}

async function checkCardBrowser(page, width) {
  await page.goto(base + '/cartao', { waitUntil: 'networkidle2' });
  assert.equal(page.url(), base + cardPath);
  await page.waitForFunction(() => document.querySelector('img.preview')?.naturalWidth === 1080);
  await page.waitForFunction(() => document.getElementById('copy-link')?.textContent === 'Copiar link da prévia');
  const layout = await page.evaluate(() => {
    const heading = document.querySelector('h1');
    return {
      heading: heading?.textContent,
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
      titleOverflow: heading.scrollWidth > heading.clientWidth,
      imageCount: document.images.length,
    };
  });
  assert.deepEqual(layout, { heading: 'RESSONÂNCIA SCHUMANN', horizontalOverflow: false, titleOverflow: false, imageCount: 1 });
  const sizes = await page.evaluate(async path => {
    const poster = document.querySelector('img.preview');
    const og = new Image();
    og.src = `${path}/og.png`;
    const share = new Image();
    share.src = new URL(document.querySelector('meta[property="og:image"]').content).pathname;
    await Promise.all([poster.decode(), og.decode(), share.decode()]);
    return [poster, og, share].map(img => [img.naturalWidth, img.naturalHeight]);
  }, cardPath);
  assert.deepEqual(sizes, [[1080, 1350], [1200, 630], [1200, 630]]);
  await page.click('#copy-link');
  await page.waitForFunction(() => /copiado|barra do navegador/.test(document.getElementById('copy-status')?.textContent));
  await page.screenshot({ path: path.join(evidence, `cartao-${width}.png`), fullPage: true });
}

async function checkBgsArchive() {
  const response = await fetch(base + '/api/bgs/spectrograms', { signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200);
  const { channels, sourcePageUrl } = await response.json();
  assert.equal(sourcePageUrl, manifest.sourcePageUrl);
  for (const { channel, sha256, originalUrl, observedPeriod, credit } of manifest.images) {
    const metadata = channels[channel];
    const imageUrl = `/api/bgs/spectrograms/${channel}/${sha256}.jpg`;
    assert.equal(metadata.imageUrl, imageUrl, channel);
    assert.equal(metadata.imageOrigin, 'archive', channel);
    assert.equal(metadata.sha256, sha256, channel);
    assert.equal(metadata.originalUrl, originalUrl, channel);
    assert.deepEqual(metadata.observedPeriod, observedPeriod, channel);
    assert.equal(metadata.credit, credit, channel);
    const image = await readArtifact(imageUrl);
    assert.equal(image.status, 200, imageUrl);
    assert.equal(image.headers['content-type'], 'image/jpeg', imageUrl);
    assert.equal(createHash('sha256').update(image.body).digest('hex'), sha256, channel);
  }
  console.log('Both BGS channels preserve their original SHA-256 and attribution through the public API.');
}

async function checkBgsLinks(page) {
  for (const { channel, sha256 } of manifest.images) {
    const label = channel === 'north' ? 'Canal Norte' : 'Canal Leste';
    const url = `${base}/api/bgs/spectrograms/${channel}/${sha256}.jpg`;
    await page.waitForSelector('[data-bgs-panel] button[aria-controls="bgs-channel-content"]');
    await page.$$eval('[data-bgs-panel] button[aria-controls="bgs-channel-content"]', (buttons, text) => {
      buttons.find(button => button.textContent === text).click();
    }, label);
    await page.waitForFunction(expected => {
      const panel = document.querySelector('#bgs-channel-content');
      const image = panel?.querySelector('img');
      const enlargement = [...(panel?.querySelectorAll('a') ?? [])].find(link => link.textContent === 'Ampliar esta imagem');
      return image?.naturalWidth > 0 && image.currentSrc === expected && enlargement?.href === expected;
    }, { timeout: 10000 }, url);
  }
}

async function checkOverviewBgsLinks(page) {
  for (const { channel, sha256 } of manifest.images) {
    const url = `${base}/api/bgs/spectrograms/${channel}/${sha256}.jpg`;
    await page.waitForFunction((id, expected) => {
      const figure = document.querySelector(`[data-overview-channel="${id}"]`);
      const image = figure?.querySelector('img');
      return image?.naturalWidth > 0 && image.currentSrc === expected && image.closest('a')?.href === expected;
    }, { timeout: 10000 }, channel, url);
  }
}

(async () => {
  assert.equal(fs.existsSync(path.join(root, '.env')), false, 'Run validation in an isolated checkout without .env');
  fs.mkdirSync(evidence, { recursive: true });
  let browser;
  let blockedReads = false;
  const fetchMarker = 'Unexpected fetch in artifact server';
  const blockFetch = `globalThis.fetch = () => { process.stderr.write('${fetchMarker}'); throw new Error('External fetch blocked'); };`;
  const preload = 'data:text/javascript,' + encodeURIComponent(blockFetch);
  const server = spawn(process.execPath, ['--import', preload, 'dist/server.cjs'], {
    cwd: root,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'production', DATA_MODE: 'live', PORT: String(port) },
  });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Artifact server startup timeout')), 10000);
      server.stdout.on('data', data => {
        process.stdout.write(data);
        if (String(data).includes('Server running')) { clearTimeout(timer); resolve(); }
      });
      server.stderr.on('data', data => {
        if (String(data).includes(fetchMarker)) blockedReads = true;
        process.stderr.write(data);
      });
      server.once('error', error => { clearTimeout(timer); reject(error); });
      server.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exit ${code}`)); });
    });
    await checkHealthEndpoint();
    await checkPublicArtifact();
    await checkCardRoutes();
    await checkBgsArchive();
    const eri = await fetch(base + '/api/eri');
    assert.equal(eri.status, 200);
    assert.deepEqual(await eri.json(), { enabled: false, status: 'Em desenvolvimento', experimental: true });
    const history = await fetch(base + '/api/history?range=24h');
    assert.equal(history.status, 503);
    assert.equal((await history.json()).error, 'history_unavailable');
    const invalid = await fetch(base + '/api/history?month=2026-13');
    assert.equal(invalid.status, 400);
    await invalid.arrayBuffer();

    let config;
    if (process.platform === 'linux') {
      const module = require('@sparticuz/chromium');
      const chromium = module.default || module;
      config = { executablePath: await chromium.executablePath(), args: chromium.args, headless: 'shell' };
    } else {
      config = { executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true };
    }
    console.log('Chromium:', config.executablePath);
    browser = await puppeteer.launch(config);
    console.log('Browser:', await browser.version());
    for (const width of [1440, 390]) {
      const page = await browser.newPage();
      await page.setViewport({ width, height: 900 });
      await page.setCacheEnabled(false);
      // The BGS archive, ERI, config and unconfigured history are local.
      // Keep the browser validation independent of the other scientific sources.
      await page.setRequestInterception(true);
      page.on('request', request => {
        const { origin, pathname } = new URL(request.url());
        const localApi = ['/api/config', '/api/eri', '/api/history', '/api/bgs/spectrograms'].includes(pathname) ||
          pathname.startsWith('/api/bgs/spectrograms/');
        if (origin === base && (!pathname.startsWith('/api/') || localApi)) return request.continue();
        return request.abort();
      });
      const errors = [];
      page.on('pageerror', error => errors.push(String(error)));
      for (const route of routes) {
        const expected = route.startsWith('/nao-') ? 404 : 200;
        for (const reload of [false, true]) {
          const response = reload
            ? await page.reload({ waitUntil: 'networkidle2', timeout: 30000 })
            : await page.goto(base + route, { waitUntil: 'networkidle2', timeout: 30000 });
          assert.equal(response.status(), expected, route);
          if (expected === 200) {
            await page.waitForFunction(url => document.querySelector('link[rel=canonical]')?.href === url,
              { timeout: 10000 }, 'https://ressonanciaschumann.com' + route);
          }
          if (route === '/indice') assert.match(await page.$eval('main', el => el.textContent), /Em desenvolvimento/);
          if (route === '/') await checkOverviewBgsLinks(page);
          if (route === '/atual') await checkBgsLinks(page);
          if (route === '/historico') {
            await page.waitForSelector('[role="alert"]', { timeout: 10000 });
            assert.match(await page.$eval('[role="alert"]', el => el.textContent), /Não foi possível consultar o histórico/);
            assert.doesNotMatch(await page.$eval('main', el => el.textContent), /Nenhum registro disponível neste período/);
          }
          assert.deepEqual(errors, []);
          console.log(JSON.stringify({ width, route, reload, status: response.status(), pageErrors: errors }));
        }
        if (route === '/indice' || route === '/historico') {
          await page.screenshot({ path: path.join(evidence, `${route.slice(1)}-${width}.png`) });
        }
      }
      await checkCardBrowser(page, width);
      assert.deepEqual(errors, []);
      await page.close();
    }
    // In live mode the freshness monitor asks the sources at startup. Every check above ran with those reads blocked.
    assert.equal(blockedReads, true, 'The network block was not exercised');
    console.log('Artifact validation passed; no production credentials or collection used.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => {
      if (server.exitCode !== null || server.signalCode !== null) return resolve();
      server.once('exit', resolve);
      server.kill();
    });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
