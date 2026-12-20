/**
 * /healthz: liveness for Render. Always 200 while the process answers, so a
 * late data source never takes the site out of rotation. The body says
 * whether a source is late: {"status":"ok"} or
 * {"status":"atrasado","atrasados":["bgs"],"fontes":{...},"verificadoEm":"..."}.
 *
 * /healthz/dados: the same freshness result for an external monitor, with 503
 * when a source is late and 200 otherwise.
 *
 * getFreshness() returns the last background check, or null when checks are
 * disabled or have not finished yet; it never waits.
 */
export function sendHealth(req, res, getFreshness = () => null) {
  const route = req.url?.split('?', 1)[0];
  if ((route !== '/healthz' && route !== '/healthz/dados') || !['GET', 'HEAD'].includes(req.method)) return false;
  const freshness = getFreshness();
  let status = 200;
  let body = { status: 'ok' };
  if (freshness) {
    body = freshness.status === 'ok'
      ? { status: 'ok', fontes: freshness.fontes, verificadoEm: freshness.verificadoEm }
      : { status: 'atrasado', atrasados: freshness.atrasados, fontes: freshness.fontes, verificadoEm: freshness.verificadoEm };
    if (route === '/healthz/dados' && freshness.status !== 'ok') status = 503;
  } else if (route === '/healthz/dados') {
    body = { status: 'verificando' };
  }
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(req.method === 'HEAD' ? undefined : payload);
  return true;
}
