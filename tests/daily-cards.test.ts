import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import express from 'express';
import { installCardPages } from '../server/services/card-pages';
import { cardsPerPage, createDailyCards } from '../server/services/daily-cards';
import { publishCard, publishTarget } from '../scripts/card/publicar.mjs';

const bundled = '6c04c036d2b9870e94c3343d';
const env = { DATA_MODE: 'live', SUPABASE_URL: 'http://127.0.0.1:1', SUPABASE_ANON_KEY: 'anon-teste', SUPABASE_SERVICE_ROLE_KEY: 'servico-teste' };
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** Banco e Storage em memória, com o mínimo da API do Supabase que o site e o envio usam. */
function memory() {
  const state = { rows: [] as any[], files: new Map<string, Buffer>(), down: false, log: [] as string[], queries: 0, failUpload: '' };
  const from = () => {
    let rows = [...state.rows], single = false, max = Infinity;
    const query: any = {
      select: () => query,
      eq: (column: string, value: unknown) => { rows = rows.filter(row => row[column] === value); return query; },
      lt: (column: string, value: string) => { rows = rows.filter(row => row[column] < value); return query; },
      order: (column: string) => { rows.sort((a, b) => b[column].localeCompare(a[column])); return query; },
      limit: (count: number) => { max = count; return query; },
      maybeSingle: () => { single = true; return query; },
      insert: async (row: any) => {
        state.log.push('insert');
        if (state.rows.some(saved => saved.card_date === row.card_date)) return { error: { code: '23505', message: 'duplicado' } };
        state.rows.push({ published: true, ...row });
        return { error: null };
      },
      then: (done: any, fail: any) => {
        state.queries++;
        return Promise.resolve(state.down ? { data: null, error: { message: 'fora do ar' } } : { data: single ? rows[0] ?? null : rows.slice(0, max), error: null }).then(done, fail);
      },
    };
    return query;
  };
  const storage = { from: (bucket: string) => ({
    upload: async (path: string, bytes: Buffer) => {
      assert.equal(bucket, 'cartoes');
      state.log.push(path.split('/')[1].split('-')[0]);
      if (state.failUpload && path.includes(state.failUpload)) return { error: { statusCode: '500', message: 'falha' } };
      if (state.files.has(path)) return { error: { statusCode: '409', message: 'já existe' } };
      state.files.set(path, bytes);
      return { error: null };
    },
    download: async (path: string) => state.files.has(path) ? { data: new Blob([new Uint8Array(state.files.get(path)!)]), error: null } : { data: null, error: { message: 'não achei' } },
  }) };
  return { state, client: { from, storage } as any };
}

function addCard(state: ReturnType<typeof memory>['state'], date: string, published = true) {
  const path = (name: string) => {
    const bytes = Buffer.from(`${name} ${date}`), file = `${date}/${name}-${sha(bytes)}.jpg`;
    state.files.set(file, bytes);
    return file;
  };
  state.rows.push({ card_date: date, published, edition_id: sha(Buffer.from(date)).slice(0, 24), generated_at: `${date}T11:31:00.000Z`,
    card_path: path('cartao'), share_path: path('link'), thumb_path: path('miniatura'),
    details: { tomsk: { credit: 'Tomsk State University, SOS-70', axisLabel: '19 a 21/12/2026', observedAt: `${date}T10:45:00.000Z`, frequencies: { f1: 7.44, f2: 13.67, f3: null } },
      bgs: { credit: 'British Geological Survey © UKRI 2026', observedDate: '2026-12-20' } } });
  return state.rows.at(-1);
}

async function serve(t: any, client: any, clock = { now: 0 }) {
  const archive = mkdtempSync(join(tmpdir(), 'schumann-cards-'));
  writeFileSync(join(archive, 'latest.json'), JSON.stringify({ id: bundled }));
  const app = express();
  installCardPages(app, archive, createDailyCards({ clientFactory: ((_url: string, key: string) => { assert.equal(key, 'anon-teste', 'o site lê com a chave anon'); return client; }) as any, env: env as any, now: () => clock.now }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); rmSync(archive, { recursive: true, force: true }); });
  const { port } = server.address() as any;
  return (path: string) => fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual' });
}

test('página do dia, imagens e arquivo mostram só os cartões publicados', async t => {
  const { state, client } = memory();
  addCard(state, '2026-12-20');
  const card = addCard(state, '2026-12-21');
  const hidden = addCard(state, '2026-12-22', false);
  const get = await serve(t, client);
  assert.equal((await get('/cartao')).headers.get('location'), '/cartao/2026-12-21');

  const page = await get('/cartao/2026-12-21');
  const html = await page.text();
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.match(html, /RESSONÂNCIA SCHUMANN \| 21\/12\/2026/);
  assert.ok(html.includes(`property="og:image" content="https://ressonanciaschumann.com/cartao/${card.share_path}"`));
  assert.match(html, /Tomsk State University, SOS-70/);
  assert.match(html, /British Geological Survey © UKRI 2026 · Uso não comercial/);
  assert.match(html, /F1 7,44 Hz · F2 13,67 Hz, leitura de/);
  assert.doesNotMatch(html, /F3|null|undefined|indisponível/);

  const image = await get(`/cartao/${card.card_path}?download=1`);
  assert.equal(image.headers.get('content-type'), 'image/jpeg');
  assert.equal(image.headers.get('content-disposition'), 'attachment; filename="ressonancia-schumann-2026-12-21.jpg"');
  assert.equal(await image.text(), 'cartao 2026-12-21');

  const archive = await (await get('/cartoes')).text();
  assert.match(archive, /dezembro de 2026/);
  assert.ok(archive.includes('/cartao/2026-12-20') && !archive.includes('2026-12-22'));
  assert.match(archive, /British Geological Survey © UKRI 2026/);
  for (const path of ['/cartao/2026-12-22', `/cartao/${hidden.card_path}`, '/cartao/2026-13-01', '/cartao/2026-12-21/cartao.jpg']) {
    assert.equal((await get(path)).status, 404, path);
  }
});

test('cartão tirado do ar some da página e da imagem em até cinco minutos', async t => {
  const { state, client } = memory(), clock = { now: 0 };
  const card = addCard(state, '2026-12-21');
  const get = await serve(t, client, clock);
  assert.equal((await get(`/cartao/${card.card_path}`)).status, 200);
  card.published = false;
  clock.now += 5 * 60_000;
  assert.equal((await get('/cartao/2026-12-21')).status, 404);
  assert.equal((await get(`/cartao/${card.card_path}`)).status, 404);
});

test('sem tabela, sem cartão ou com o Supabase fora do ar, vale a edição do pacote ou a última leitura', async t => {
  const { state, client } = memory(), clock = { now: 0 };
  state.down = true;
  const get = await serve(t, client, clock);
  assert.equal((await get('/cartao')).headers.get('location'), `/cartao/${bundled}`);
  assert.equal((await get('/cartoes')).headers.get('location'), '/cartao');
  const queries = state.queries;
  await get('/cartao');
  assert.equal(state.queries, queries, 'não insiste a cada visita');
  state.down = false; clock.now += 60_000;
  addCard(state, '2026-12-21');
  assert.equal((await get('/cartao')).headers.get('location'), '/cartao/2026-12-21');
  state.down = true; clock.now += 10 * 60_000;
  assert.equal((await get('/cartao')).headers.get('location'), '/cartao/2026-12-21', 'mantém a última leitura');
});

test('arquivo longo tem "ver mais antigos" sem repetir nem pular dias', async t => {
  const { state, client } = memory();
  const total = cardsPerPage + 5;
  for (let i = 0; i < total; i++) addCard(state, new Date(Date.UTC(2026, 11, 21 + i)).toISOString().slice(0, 10));
  const get = await serve(t, client);
  const days = (html: string) => [...html.matchAll(/<li><a href="\/cartao\/(\d{4}-\d\d-\d\d)"/g)].map(match => match[1]);
  const first = await (await get('/cartoes')).text();
  const older = first.match(/\/cartoes\?antes=(\d{4}-\d\d-\d\d)/)![1];
  const second = await (await get(`/cartoes?antes=${older}`)).text();
  assert.equal(new Set([...days(first), ...days(second)]).size, total);
  assert.doesNotMatch(second, /Ver mais antigos/);
});

test('só o GitHub Actions, na main, grava em produção', () => {
  const key = { SUPABASE_SERVICE_ROLE_KEY: 'teste' }, main = { GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/main' };
  assert.throws(() => publishTarget({ ...key, SUPABASE_URL: 'ayutlntfobofyxzjsywb', GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/corrige-cartao' }), /Só a main/);
  assert.throws(() => publishTarget({ ...key, SUPABASE_URL: 'ayutlntfobofyxzjsywb' }), /GitHub Actions/);
  assert.throws(() => publishTarget({ ...key, SUPABASE_URL: 'https://outro.supabase.co', ...main }), /não autorizado/);
  assert.throws(() => publishTarget({ SUPABASE_URL: 'ayutlntfobofyxzjsywb', ...main }), /chave/);
  assert.equal(publishTarget({ ...key, SUPABASE_URL: 'ayutlntfobofyxzjsywb', ...main }).url, 'https://ayutlntfobofyxzjsywb.supabase.co');
});

test('sem cartão do dia, nada é enviado', async t => {
  const archive = mkdtempSync(join(tmpdir(), 'schumann-cards-'));
  t.after(() => rmSync(archive, { recursive: true, force: true }));
  const { state, client } = memory();
  assert.deepEqual(await publishCard({ archive, date: '2026-12-21', client }), { state: 'no_card', date: '2026-12-21' });
  assert.deepEqual(state.log, []);
});

test('conferência do disparo diário: sem cache, só cartões publicados, null se o banco falhar', async () => {
  const { state, client } = memory();
  const cards = createDailyCards({ clientFactory: (() => client) as any, env: env as any });
  assert.equal(await cards.exists('2026-12-22'), false);
  state.rows.push({ card_date: '2026-12-22', published: true });
  assert.equal(await cards.exists('2026-12-22'), true, 'sem esperar o cache de 5 minutos');
  state.rows[0].published = false;
  assert.equal(await cards.exists('2026-12-22'), false);
  state.down = true;
  assert.equal(await cards.exists('2026-12-22'), null);
  assert.equal(await createDailyCards({ env: {} as any }).exists('2026-12-22'), null);
});
