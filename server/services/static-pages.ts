import express, { type Express, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';

export const pageRoutes = [
  '/', '/atual', '/historico', '/estacoes', '/indice', '/geomagnetica', '/solar', '/metodologia',
  '/artigos', '/artigos/o-que-e-ressonancia-schumann',
  '/artigos/ressonancia-schumann-hoje', '/artigos/batimento-cardiaco-da-terra',
] as const;

const pageAliases = new Map<string, string>([['/index.html', '/']]);
for (const route of pageRoutes) {
  if (route === '/') continue;
  pageAliases.set(`${route}/`, route);
  pageAliases.set(`${route}.html`, route);
}

/** Serve explicit editorial routes before directories such as public/artigos. */
export function installStaticPages(app: Express, publicPath: string, prerender: boolean) {
  // The build replaces index.html with the rendered Home. Keep the original
  // shell in memory so later pages never render from another page's HTML/head.
  const shell = prerender ? fs.readFileSync(path.join(publicPath, 'index.html'), 'utf8') : null;
  const notFoundPath = path.join(publicPath, '404.html');
  const sendNotFound = (res: Response) => {
    if (fs.existsSync(notFoundPath)) return res.status(404).sendFile(notFoundPath);
    return res.status(404).send('Página não encontrada');
  };

  app.get('*', (req, res, next) => {
    const requested = req.params[0];
    if (requested === '/404.html') return sendNotFound(res);
    if (prerender && (requested === '/404' || requested === '/404/')) return res.type('html').send(shell);
    const route = pageAliases.get(requested) ?? requested;
    if (!(pageRoutes as readonly string[]).includes(route)) return next();

    if (req.path !== route) {
      const queryIndex = req.originalUrl.indexOf('?');
      const query = queryIndex < 0 ? '' : req.originalUrl.slice(queryIndex);
      return res.redirect(301, route + query);
    }
    if (prerender) return res.type('html').send(shell);
    const file = route === '/' ? 'index.html' : `${route.slice(1)}.html`;
    res.sendFile(path.join(publicPath, file), error => {
      if (error) next(error);
    });
  });
  // The bundle, source map and verified BGS archive are outside this document root.
  app.use(express.static(publicPath, { dotfiles: 'ignore', index: false, redirect: false }));
  app.get('*', (_req, res) => sendNotFound(res));
}
