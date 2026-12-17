import path from 'node:path';
import type { RequestHandler } from 'express';

// Vite copies the public crawler files to dist/public for production.
function serveCrawlerFile(name: 'sitemap.xml' | 'robots.txt', contentType: string, root: string, production: boolean): RequestHandler {
  const file = path.join(root, production ? 'dist/public' : 'public', name);
  return (_req, res, next) => {
    res.type(contentType).sendFile(file, error => {
      if (error) next(error);
    });
  };
}

export function createSitemapHandler(root = process.cwd(), production = process.env.NODE_ENV === 'production'): RequestHandler {
  return serveCrawlerFile('sitemap.xml', 'application/xml', root, production);
}

export function createRobotsHandler(root = process.cwd(), production = process.env.NODE_ENV === 'production'): RequestHandler {
  return serveCrawlerFile('robots.txt', 'text/plain', root, production);
}
