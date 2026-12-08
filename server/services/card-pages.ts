import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Express, NextFunction, Request, Response } from 'express';

const editionId = /^[0-9a-f]{24}$/;
const sharingImageFile = /^og-[0-9a-f]{24}\.jpg$/;
const noCache = { 'Cache-Control': 'no-store' };
const immutable = { 'Cache-Control': 'public, max-age=31536000, immutable' };

export function installCardPages(app: Express, archive: string) {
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

  app.get('/cartao', (_req, res, next) => {
    if (!latest) return next();
    res.set(noCache).redirect(302, `/cartao/${latest}`);
  });
  app.get('/cartao/copy-link.js', (_req, res, next) => {
    if (!latest) return next();
    send(res, next, 'copy-link.js');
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
