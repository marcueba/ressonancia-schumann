import test from 'node:test';
import assert from 'node:assert/strict';
import { createFreshnessMonitor, evaluateFreshness } from '../server/services/freshness.mjs';
import { sendHealth } from '../server/services/healthz.mjs';

const NOW = Date.parse('2026-12-20T15:00:00Z'); // after the BGS daily publication

test('Fontes em dia resultam em status ok', () => {
  const r = evaluateFreshness({ historyLatest: '2026-12-20T12:00:00Z', tomskUpdated: '2026-12-20T13:00:00Z', bgsDates: ['2026-12-19', '2026-12-19'] }, NOW);
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.atrasados, []);
});

test('Cada fonte atrasada é nomeada', () => {
  const r = evaluateFreshness({ historyLatest: '2026-09-30T07:38:13Z', tomskUpdated: '2026-12-20T13:00:00Z', bgsDates: ['2026-11-14', '2026-11-14'] }, NOW);
  assert.equal(r.status, 'atrasado');
  assert.deepEqual(r.atrasados, ['historico', 'bgs']);
  assert.equal(r.fontes.tomsk, 'ok');
});

test('Antes das 11h UTC, o BGS de dois dias atrás ainda é normal', () => {
  const morning = Date.parse('2026-12-20T09:00:00Z');
  assert.equal(evaluateFreshness({ historyLatest: '2026-12-20T08:00:00Z', tomskUpdated: '2026-12-20T08:00:00Z', bgsDates: ['2026-12-18'] }, morning).fontes.bgs, 'ok');
  assert.equal(evaluateFreshness({ historyLatest: '2026-12-20T08:00:00Z', tomskUpdated: '2026-12-20T08:00:00Z', bgsDates: ['2026-12-18'] }, NOW).fontes.bgs, 'atrasado');
});

test('Fonte sem leitura conta como problema, não como ok', () => {
  const r = evaluateFreshness({ historyLatest: null, tomskUpdated: '2026-12-20T13:00:00Z', bgsDates: [] }, NOW);
  assert.deepEqual(r.atrasados, ['historico', 'bgs']);
  assert.equal(r.fontes.historico, 'sem_leitura');
});

function call(url: string, method = 'GET', freshness: unknown = null) {
  let status = 0; let headers: Record<string, unknown> = {}; let body = '';
  const handled = sendHealth({ url, method } as any, {
    writeHead(s: number, h: Record<string, unknown>) { status = s; headers = h; },
    end(chunk?: string) { body = chunk ?? ''; },
  } as any, () => freshness as any);
  return { handled, status, headers, body: body ? JSON.parse(body) : null };
}

test('/healthz fica 200 mesmo com dado atrasado e diz qual está atrasado', () => {
  const late = evaluateFreshness({ historyLatest: '2026-09-30T07:38:13Z', tomskUpdated: '2026-12-20T13:00:00Z', bgsDates: ['2026-12-19'] }, NOW);
  const r = call('/healthz', 'GET', late);
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'atrasado');
  assert.deepEqual(r.body.atrasados, ['historico']);
  assert.equal(r.headers['Cache-Control'], 'no-store');
  assert.equal(call('/healthz/dados', 'GET', late).status, 503);
});

test('/healthz sem verificação continua com o corpo antigo', () => {
  assert.deepEqual(call('/healthz').body, { status: 'ok' });
  assert.equal(call('/healthz', 'HEAD').body, null);
  assert.equal(call('/healthz', 'POST').handled, false);
  assert.equal(call('/healthzx').handled, false);
});

test('O monitor nunca espera nem falha quando uma leitura lança erro', async () => {
  let t = NOW;
  const monitor = createFreshnessMonitor({
    getHistoryLatest: async () => { throw new Error('banco fora'); },
    getTomskUpdated: async () => '2026-12-20T14:00:00Z',
    getBgsDates: async () => ['2026-12-19', '2026-12-19'],
    intervalMs: 60_000, now: () => t,
  });
  assert.equal(monitor.snapshot(), null, 'primeira chamada só dispara a verificação');
  const r = await monitor.refresh();
  assert.equal(r.status, 'atrasado');
  assert.deepEqual(r.atrasados, ['historico']);
  assert.equal(monitor.snapshot(), r);
});
