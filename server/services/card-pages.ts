import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Express, NextFunction, Request, Response } from 'express';
import { renderArchive, renderDailyCard } from './daily-card-html';
import { cardsPerPage, type DailyCards } from './daily-cards';

const editionId = /^[0-9a-f]{24}$/;
const sharingImageFile = /^og-[0-9a-f]{24}\.jpg$/;
const cardDate = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const noCache = { 'Cache-Control': 'no-store' };
const immutable = { 'Cache-Control': 'public, max-age=31536000, immutable' };

/** Edições que vão no pacote (archive) e cartões diários do Supabase (daily). */
export function installCardPages(app: Express, archive: string, daily?: DailyCards) {
  const pointer = path.join(archive, 'latest.json');
  const latest = existsSync(pointer) ? JSON.parse(readFileSync(pointer, 'utf8')).id : undefined;
  if (latest !== undefined && (typeof latest !== 'string' || !editionId.test(latest))) {
    throw new Error('Identificador da edição do cartão inválido.');
  }

  const send = (res: Response, next: NextFunction, file: string, headers = noCache) => {
    res.sendFile(file, { root: archive, headers, cacheControl: false }, error => {
      if (error && !res.headersSent) next('status' in error && error.status === 404 ? undefined : error);
    });
  };

  app.get('/cartao', async (_req, res, next) => {
    // Sem cartão no Supabase, ou com ele fora do ar, vale a última edição do pacote.
    const target = (await daily?.latest())?.card_date ?? latest;
    if (!target) return next();
    res.set(noCache).redirect(302, `/cartao/${target}`);
  });
  app.get('/cartoes', async (req, res) => {
    const before = typeof req.query.antes === 'string' && cardDate.test(req.query.antes) ? req.query.antes : undefined;
    const cards = await daily?.list(before);
    if (!cards?.length) return res.set(noCache).redirect(302, before ? '/cartoes' : '/cartao');
    const page = cards.slice(0, cardsPerPage);
    res.set(noCache).type('html').send(renderArchive(page, cards.length > page.length ? page.at(-1)!.card_date : null));
  });
  app.get('/cartao/copy-link.js', (_req, res, next) => {
    if (!latest) return next();
    send(res, next, 'copy-link.js');
  });
  app.get('/cartao/:date', async (req: Request<{ date: string }>, res, next) => {
    const card = cardDate.test(req.params.date) ? await daily?.byDate(req.params.date) : null;
    if (!card) return next();
    res.set(noCache).type('html').send(renderDailyCard(card));
  });
  app.get('/cartao/:date/:file', async (req: Request<{ date: string; file: string }>, res, next) => {
    const { date, file } = req.params;
    const card = cardDate.test(date) ? await daily?.byDate(date) : null;
    // Só abre imagens de um cartão publicado.
    const path = card && [card.card_path, card.share_path, card.thumb_path].find(name => name === `${date}/${file}`);
    const bytes = path ? await daily!.image(path) : null;
    if (!bytes) return next();
    if (req.query.download === '1') res.set('Content-Disposition', `attachment; filename="ressonancia-schumann-${date}.jpg"`);
    // Um dia, e não para sempre: um cartão tirado do ar também sai dos navegadores.
    res.set('Cache-Control', 'public, max-age=86400').type('image/jpeg').send(bytes);
  });
  app.get('/cartao/:id', (req: Request<{ id: string }>, res, next) => {
    if (!editionId.test(req.params.id)) return next();
    send(res, next, `${req.params.id}/index.html`);
  });
  app.get('/cartao/:id/:file', (req: Request<{ id: string; file: string }>, res, next) => {
    const { id, file } = req.params;
    if (!editionId.test(id) || (file !== 'card.png' && file !== 'og.png' && !sharingImageFile.test(file))) return next();
    const download = file === 'card.png' && req.query.download === '1';
    const headers = download
      ? { ...noCache, 'Content-Disposition': `attachment; filename="schumann-${id}.png"` }
      : immutable;
    send(res, next, `${id}/${file}`, headers);
  });
}
