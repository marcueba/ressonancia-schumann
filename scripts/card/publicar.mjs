// Envia o cartão do dia, já verificado, ao Supabase: imagens primeiro, registro por último.
import assert from 'node:assert/strict';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import puppeteer from 'puppeteer-core';
import { localDate, sha256 } from './dados.mjs';
import { readDailyCandidate } from './daily.mjs';
import { shareFilename } from './share-image.mjs';

const productionHost = 'ayutlntfobofyxzjsywb.supabase.co';
const maxBytes = 2 * 1024 * 1024;

/** Só o GitHub Actions grava em produção; fora dele, apenas um banco local. */
export function publishTarget(env) {
  const raw = env.SUPABASE_URL ?? '';
  const url = new URL(raw.startsWith('http') ? raw : `https://${raw}.supabase.co`);
  const local = url.hostname === '127.0.0.1';
  assert.ok(local || (url.protocol === 'https:' && url.hostname === productionHost), 'Destino Supabase não autorizado.');
  assert.ok(local || env.GITHUB_ACTIONS === 'true', 'Só o GitHub Actions publica cartões em produção.');
  assert.ok(local || env.GITHUB_REF === 'refs/heads/main', 'Só a main publica cartões em produção.');
  assert.ok(env.SUPABASE_SERVICE_ROLE_KEY, 'Falta a chave de serviço.');
  return { url: url.origin, key: env.SUPABASE_SERVICE_ROLE_KEY };
}

/** O cartão em JPEG 1080 × 1350 e a miniatura 360 × 450 do arquivo. */
export async function toJpegs(png) {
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
    const shot = async (width, height, quality) => {
      await page.setViewport({ width, height, deviceScaleFactor: 1 });
      await page.setContent(`<style>body{margin:0}img{display:block;width:${width}px;height:${height}px}</style><img src="data:image/png;base64,${png.toString('base64')}">`, { waitUntil: 'load' });
      await page.evaluate(() => document.querySelector('img').decode());
      return Buffer.from(await page.screenshot({ type: 'jpeg', quality }));
    };
    return { card: await shot(1080, 1350, 90), thumb: await shot(360, 450, 80) };
  } finally {
    await browser.close();
  }
}

async function prepareImages(folder, convert) {
  const edition = join(folder, 'edition');
  const snapshot = JSON.parse(await readFile(join(edition, 'preview.json'), 'utf8'));
  const { card, thumb } = await convert(await readFile(join(edition, 'card.png')));
  const share = await readFile(join(edition, shareFilename(snapshot.sharingImages[0].sha256)));
  const images = [['card_path', 'cartao', card], ['share_path', 'link', share], ['thumb_path', 'miniatura', thumb]];
  for (const [, name, bytes] of images) assert.ok(bytes.length > 0 && bytes.length <= maxBytes, `Tamanho inválido: ${name}.`);
  return { snapshot, images };
}

/** Teste: grava em disco os mesmos três JPEG que seriam enviados. Não usa chave nem rede. */
export async function rehearseCard({ archive, date, convert = toJpegs }) {
  const folder = join(archive, date);
  assert.ok(await readDailyCandidate(folder), 'Não há cartão do dia para testar.');
  const { snapshot, images } = await prepareImages(folder, convert);
  const output = join(archive, 'teste');
  await mkdir(output, { recursive: true });
  for (const [, name, bytes] of images) await writeFile(join(output, `${name}.jpg`), bytes);
  return { state: 'rehearsed', date, editionId: snapshot.id, bytes: images.reduce((sum, [, , bytes]) => sum + bytes.length, 0) };
}

export async function publishCard({ archive, date, client, convert = toJpegs }) {
  const folder = join(archive, date);
  const report = await readDailyCandidate(folder); // confere hashes, créditos e dimensões
  if (!report) return { state: 'no_card', date };

  const table = client.from('daily_cards');
  const { data: saved, error: readError } = await table.select('edition_id').eq('card_date', date).maybeSingle();
  if (readError) throw new Error(`Leitura de daily_cards falhou: ${readError.message}`);
  if (saved) return { state: 'already_published', date, editionId: saved.edition_id };

  const { snapshot, images } = await prepareImages(folder, convert);
  const paths = {};
  for (const [column, name, bytes] of images) {
    paths[column] = `${date}/${name}-${sha256(bytes)}.jpg`;
    const { error } = await client.storage.from('cartoes').upload(paths[column], bytes, {
      contentType: 'image/jpeg', cacheControl: '86400', upsert: false,
    });
    // O nome traz o hash do conteúdo: se já existe, é o mesmo arquivo de uma tentativa anterior.
    if (error && String(error.statusCode) !== '409') throw new Error(`Envio de ${name} falhou: ${error.message}`);
  }

  const { tomsk, bgs } = snapshot.spectrograms;
  const { error } = await client.from('daily_cards').insert({
    card_date: date, edition_id: snapshot.id, generated_at: snapshot.generatedAt, ...paths,
    details: {
      tomsk: { credit: tomsk.credit, axisLabel: tomsk.axisLabel, observedAt: tomsk.observedAt, frequencies: tomsk.frequencies },
      bgs: { credit: bgs[0].credit, observedDate: bgs[0].observedDate },
    },
  });
  if (error?.code === '23505') return { state: 'already_published', date };
  if (error) throw new Error(`Registro do cartão falhou: ${error.message}`);
  return { state: 'published', date, editionId: snapshot.id, bytes: images.reduce((sum, [, , bytes]) => sum + bytes.length, 0) };
}

if (process.argv[1] && process.argv[1] !== '-' && await realpath(fileURLToPath(import.meta.url)) === await realpath(process.argv[1])) {
  const { values } = parseArgs({ options: { archive: { type: 'string' }, teste: { type: 'boolean' } } });
  assert.ok(values.archive, 'Uso: npm run card:publish -- --archive=/pasta-privada [--teste]');
  const archive = resolve(values.archive), date = localDate(new Date().toISOString());
  if (values.teste) {
    console.log(JSON.stringify(await rehearseCard({ archive, date })));
  } else {
    const { url, key } = publishTarget(process.env);
    const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    console.log(JSON.stringify(await publishCard({ archive, date, client })));
  }
}
